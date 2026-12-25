import { contrastPairs, SOLID_ROLES } from '../audit.js';
import { SHADCN_COLORS } from '../emit/shadcn.js';
import { mix, oklch, parseColor, RAMP_STEPS, wcag } from '../engine/color.js';
import { hoverOf, resolveLayers, textOn, type Layers } from '../engine/resolve.js';
import { SPACE_UNIT } from '../engine/scales.js';
import type { Brief } from '../schema.js';
import { getStyle, TYPE_STEPS, type StyleId } from '../style.js';
import { aliasPath, colorCss, isAlias, resolveToken, type ColorValue, type Dimension } from '../tokens.js';
import { emptyTheme, readColor, readQuantity, readTheme, ThemeView, Unreadable, type Mode, type Quantity, type ThemeVars } from './css.js';
import { readTokens, TOKEN_FILE, type TokenNames } from './tokens.js';
import { colorRole, fontFamily, isChannel, quantityToken, rampFor, rampStep, RAMP_STEP, sharedPrefix, SUBJECTS, topic, wordsOf } from './names.js';

/**
 * Turns the variables or design tokens of an existing theme into a brief and overrides. Values that were found are kept exactly;
 * what the theme does not define is chosen by Kaava to fit them, so every contrast failure left is one the
 * theme already had.
 */

export interface ImportOptions {
  name?: string;
  description?: string;
  /** Wins over the color found in the files. */
  brandColor?: string;
  style?: StyleId;
  /** Move the colors that fail contrast just far enough to pass, instead of keeping them. */
  fixContrast?: boolean;
}

export interface Placement {
  /** A CSS variable, or the path of a token from a token file. */
  variable: string;
  /** Kaava's token path, e.g. `color.surface-muted`. */
  token: string;
  /** Values as the theme had them. Colors differ per mode; anything else has only `light`. */
  light?: string;
  dark?: string;
}

export interface Unplaced {
  variables: string[];
  reason: string;
}

export interface ContrastProblem {
  mode: Mode;
  fg: string;
  hex: string;
  /** Backgrounds it fails on, with the ratio reached. */
  on: { bg: string; ratio: number }[];
  min: number;
  /** Overrides that would make it pass everywhere, moving as little as possible. */
  fix?: Record<string, string>;
}

export interface ImportResult {
  brief: Brief;
  overrides: Record<string, string>;
  /** The kind of theme that was recognized. */
  format: 'shadcn' | 'tailwind' | 'css' | 'tokens';
  modes: Mode[];
  /** Variables read. */
  count: number;
  placed: Placement[];
  unplaced: Unplaced[];
  /** Color roles the theme had nothing for. */
  filled: string[];
  problems: ContrastProblem[];
  /** Problems that were fixed, with `fixContrast`. */
  fixed: ContrastProblem[];
  notes: string[];
}

type Roles = Map<string, { color: ColorValue; variable: string }>;

const SHADCN_ROLE = new Map(SHADCN_COLORS.map(([variable, token]) => [variable, token.slice('color.'.length)]));
/** shadcn has three quiet fills where Kaava has one; `muted` speaks for them, and so on. */
const SHADCN_FIRST = new Set(['background', 'foreground', 'card', 'primary', 'primary-foreground', 'muted', 'muted-foreground', 'destructive', 'destructive-foreground', 'border', 'input', 'ring']);

const REASON = {
  unknown: 'the name does not match a Kaava role',
  value: 'the value is not one Kaava can read',
  spacing: `Kaava spaces everything in steps of ${SPACE_UNIT}px`,
  shadow: "shadows come from Kaava's style",
  ramp: 'Kaava has no ramp for this scale',
  chart: 'Kaava derives chart and sidebar colors from the other roles',
  secondary: 'Kaava has one accent color besides the brand color',
  invisible: 'fully transparent',
  faint: 'too close to the page color to be text',
  bold: 'too far from the page color to be a surface',
  overlay: 'a see-through layer for hover, where Kaava has a color of its own',
} as const;

const toPx = (q: { value: number; unit: string }): number => (q.unit === 'rem' ? q.value * 16 : q.value);
const chromatic = (c: ColorValue): boolean => c.components[1] >= 0.04;
const quote = (q: Quantity): string => `${q.value}${q.unit}`;

class Importer {
  private readonly placed = new Map<string, Placement>();
  private readonly left = new Map<string, string>();
  private readonly notes: string[] = [];
  private readonly roles: Record<Mode, Roles> = { light: new Map(), dark: new Map() };
  private readonly overrides: Record<string, string> = {};
  private readonly prefix: string;
  private readonly views: Partial<Record<Mode, ThemeView>>;
  private names: string[];
  private readonly shadcn: boolean;
  private readonly skipped: number;

  constructor(
    views: Partial<Record<Mode, ThemeView>>,
    private readonly options: ImportOptions,
    private readonly source: 'tailwind' | 'css' | 'tokens',
    skipped: Map<string, string>,
  ) {
    this.views = views;
    for (const [name, reason] of skipped) this.left.set(name, reason);
    this.skipped = skipped.size;
    this.names = [...new Set(Object.values(views).flatMap((v) => v.names()))].filter((n) => !n.startsWith('--tw-'));
    const has = (n: string): boolean => this.names.includes(`--${n}`) || this.names.includes(`--color-${n}`);
    this.shadcn = has('background') && has('foreground') && (has('primary-foreground') || has('card-foreground') || has('muted-foreground'));
    this.prefix = this.shadcn ? '' : sharedPrefix(this.names);
    // Tailwind's `--color-primary: var(--primary)` only makes a utility of a variable that is there already.
    const known = new Set(this.names);
    this.names = this.names.filter((n) => !this.modes.every((m) => {
      const raw = this.views[m]!.raw(n);
      const target = raw && /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw)?.[1];
      return raw === undefined || (n === `--color-${target?.slice(2)}` && known.has(target!));
    }));
  }

  private get modes(): Mode[] {
    return (['light', 'dark'] as const).filter((m) => this.views[m]);
  }

  /** Read a variable in the modes there are; a problem in every mode is why it is left out. */
  private read<T>(name: string, reader: (value: string) => T | undefined): Partial<Record<Mode, T>> | string {
    const out: Partial<Record<Mode, T>> = {};
    let problem: string = REASON.value;
    for (const mode of this.modes) {
      if (this.views[mode]!.raw(name) === undefined) continue;
      try {
        const value = reader(this.views[mode]!.value(name));
        if (value !== undefined) out[mode] = value;
      } catch (err) {
        if (!(err instanceof Unreadable)) throw err;
        problem = err.message;
      }
    }
    return Object.keys(out).length ? out : problem;
  }

  run(): ImportResult {
    const colors = new Map<string, Partial<Record<Mode, ColorValue>>>();
    const rest: string[] = [];
    for (const name of this.names) {
      const found = this.read(name, readColor);
      if (typeof found === 'string') rest.push(name);
      else colors.set(name, found);
    }

    const ramps = this.colors(colors);
    const brief = this.brief(colors, ramps);
    this.tint(brief);
    this.ramps(ramps, colors);
    this.quantities(rest, brief);

    this.colorOverrides(brief);
    let problems = this.problems(brief);
    const fixed = this.options.fixContrast ? problems.filter((p) => p.fix) : [];
    if (fixed.length) {
      for (const { fix } of fixed) Object.assign(this.overrides, fix);
      problems = this.problems(brief);
    }
    const filled = [...resolveLayers(brief).light.keys()].map((p) => p.slice('color.'.length)).filter((r) => !this.roles.light.has(r) && !this.roles.dark.has(r));

    return {
      brief,
      overrides: this.overrides,
      format: this.shadcn && this.source !== 'tokens' ? 'shadcn' : this.source,
      modes: this.modes,
      count: this.names.length + this.skipped,
      placed: [...this.placed.values()],
      unplaced: this.unplaced(),
      filled,
      problems,
      fixed,
      notes: this.notes,
    };
  }

  // Colors

  /** Give each color variable its role. Returns the scales that were found, by stem. */
  private colors(colors: Map<string, Partial<Record<Mode, ColorValue>>>): Map<string, Map<string, string>> {
    const ramps = new Map<string, Map<string, string>>();
    interface Candidate {
      name: string;
      reading: string;
      rank: number;
    }
    const candidates: Candidate[] = [];
    const known = new Set([...colors.keys()].map((n) => wordsOf(n, this.prefix).join('-')));

    for (const name of colors.keys()) {
      const words = wordsOf(name, this.prefix.length && name.startsWith(`--${this.prefix}`) ? this.prefix : '');
      const plain = words.join('-').replace(/^color-/, '');
      if (this.shadcn && SHADCN_ROLE.has(plain)) {
        if (/^(?:chart|sidebar)/.test(plain)) this.left.set(name, REASON.chart);
        else candidates.push({ name, reading: SHADCN_ROLE.get(plain)!, rank: SHADCN_FIRST.has(plain) ? 0 : 1 });
        continue;
      }
      if (isChannel(words) && known.has(words.slice(0, -1).join('-'))) continue;
      let reading = colorRole(words);
      // `bg-primary` next to `bg-secondary` is the main background, not the brand's.
      const page = colors.get(name)!.light;
      if (reading === 'primary' && words.length > 1 && words.includes('primary') && page && !chromatic(page) && page.components[0] > 0.93) reading = 'bg';
      if (reading) {
        // Short names first; among equals the one that says it in Kaava's own words, or names the input it outlines.
        const literal = SUBJECTS.some((s) => words.includes(s)) || words.some((w) => /^(?:input|control|body|page)$/.test(w));
        const nearly = literal ? 1.5 : reading.startsWith('fg') && words.includes('surface') ? 1 : 0;
        // Next to a `default`, "neutral" is a status color of its own.
        candidates.push({ name, reading, rank: 2 + words.length - nearly + (words.includes('neutral') ? 2 : 0) });
        continue;
      }
      const step = rampStep(words);
      if (step) {
        const scale = ramps.get(step.stem) ?? new Map<string, string>();
        ramps.set(step.stem, scale.set(step.step, name));
        continue;
      }
      const about = topic(words);
      this.left.set(name, about ? REASON[about] : REASON.unknown);
    }

    // A theme without a "primary" or "brand" uses its accent as one.
    const fills = new Set(candidates.map((c) => c.reading));
    if (!fills.has('primary') && !rampsHave(ramps, 'primary') && fills.has('accent')) {
      for (const c of candidates) c.reading = c.reading.replace(/\baccent\b/, 'primary');
    }
    // Two brand colors under the names "primary" and "secondary".
    const second = candidates.find((c) => c.reading === 'secondary');
    const secondIsAccent = !fills.has('accent') && !!second && Object.values(colors.get(second.name)!).every(chromatic);
    for (const c of [...candidates]) {
      if (!c.reading.includes('secondary')) continue;
      if (secondIsAccent) c.reading = c.reading.replace('secondary', 'accent');
      else {
        candidates.splice(candidates.indexOf(c), 1);
        this.left.set(c.name, REASON.secondary);
      }
    }

    candidates.sort((a, b) => a.rank - b.rank);
    // The page and the fills come first: they decide what an ambiguous name means.
    const settled = (c: Candidate): number => (c.reading.endsWith('?') ? 1 : 0);
    for (const c of candidates.sort((a, b) => settled(a) - settled(b))) this.place(c.name, c.reading, colors.get(c.name)!);
    return ramps;
  }

  private bg(mode: Mode): string {
    return this.roles[mode].get('bg')?.color.hex ?? (mode === 'light' ? '#ffffff' : '#0a0a0a');
  }

  /** What an ambiguous name stands for, going by its color. */
  private settle(reading: string, value: ColorValue, mode: Mode): string | undefined {
    const onPage = wcag(this.solid(value, reading, mode).hex, this.bg(mode));
    // "Surface" or "container" can also mean the strong fill.
    const tinted = /^([a-z]+)-subtle$/.exec(reading)?.[1];
    if (tinted && onPage >= 2.5) return this.roles[mode].has(tinted) ? undefined : tinted;
    if (reading === 'muted?') return onPage >= 3 ? 'fg-muted' : 'surface-muted';
    // And "strong" text in a color can be the text on its strong fill.
    const on = /^on-([a-z]+)-subtle$/.exec(reading)?.[1];
    if (on && onPage < 3 && !this.roles[mode].has(`on-${on}`) && wcag(value.hex, this.roles[mode].get(on)?.color.hex ?? value.hex) >= 3) return `on-${on}`;
    const subject = /^(.*)-text\?$/.exec(reading)?.[1];
    if (!subject) return reading;
    // `--text-primary` in a grey is the main text, not the brand's.
    if (subject === 'primary' && onPage >= (chromatic(value) ? 15 : 7) && !this.roles[mode].has('fg')) return 'fg';
    if (onPage >= 3) return `${subject}-text`;
    const fill = this.roles[mode].get(subject)?.color.hex;
    return fill && wcag(value.hex, fill) >= 3 ? `on-${subject}` : undefined;
  }

  private place(name: string, reading: string, values: Partial<Record<Mode, ColorValue>>): void {
    const first = values.light ? 'light' : 'dark';
    const role = this.settle(reading, values[first]!, first);
    if (!role) {
      this.left.set(name, REASON.unknown);
      return;
    }
    if (Object.values(values).every((v) => v.alpha === 0)) {
      this.left.set(name, REASON.invisible);
      return;
    }
    if (role.endsWith('-hover') && Object.values(values).every((v) => (v.alpha ?? 1) < 0.5)) {
      this.left.set(name, REASON.overlay);
      return;
    }
    // The value has to fit the name: text that is barely there is a tint, and a surface that stands out is a button.
    // shadcn's names are known for sure.
    if (!this.shadcn) {
      const onPage = this.modes.flatMap((m) => (values[m] ? [wcag(this.solid(values[m], role, m).hex, this.bg(m))] : []));
      const misfit = /^fg|-text$/.test(role) && onPage.every((r) => r < 2) ? REASON.faint : /^surface/.test(role) && onPage.some((r) => r > 2) ? REASON.bold : undefined;
      if (misfit) {
        this.left.set(name, misfit);
        return;
      }
    }
    const taken = this.roles.light.get(role) ?? this.roles.dark.get(role);
    if (taken) {
      const same = this.modes.every((m) => !values[m] || !this.roles[m].get(role) || colorCss(this.roles[m].get(role)!.color) === colorCss(this.solid(values[m]!, role, m)));
      if (!same) this.left.set(name, `${taken.variable} already fills the ${role} role, with another color`);
      return;
    }
    const placement: Placement = { variable: name, token: `color.${role}` };
    for (const mode of this.modes) {
      const value = values[mode];
      if (!value || value.alpha === 0) continue;
      this.roles[mode].set(role, { color: this.solid(value, role, mode), variable: name });
      placement[mode] = colorCss(value);
    }
    this.placed.set(name, placement);
  }

  /** Contrast is only known for opaque colors, so a translucent one is painted onto the page. Dividers may stay translucent. */
  private solid(value: ColorValue, role: string, mode: Mode): ColorValue {
    if (value.alpha === undefined || role === 'border') return value;
    return parseColor(mix(value.hex, this.bg(mode), value.alpha));
  }

  // Brief

  private brief(colors: Map<string, Partial<Record<Mode, ColorValue>>>, ramps: Map<string, Map<string, string>>): Brief {
    const main = this.modes[0]!;
    let brand = this.options.brandColor && parseColor(this.options.brandColor).hex;
    if (!brand) brand = (this.roles.light.get('primary') ?? this.roles.dark.get('primary'))?.color.hex;
    if (!brand) {
      for (const [stem, steps] of ramps) {
        if (rampFor(stem) !== 'primary') continue;
        const step = [...steps.keys()].filter((s) => RAMP_STEP.test(s)).sort((a, b) => Math.abs(Number(a) - 500) - Math.abs(Number(b) - 500))[0];
        const value = step && colors.get(steps.get(step)!)?.[main];
        if (!value) continue;
        brand = value.hex;
        this.notes.push(`No variable says which color the brand uses, so it is step ${step} of the ${stem} scale (${brand}). Pass a brand color if buttons use another step.`);
        break;
      }
    }
    if (!brand) {
      const link = this.roles[main].get('primary-text');
      if (link && chromatic(link.color)) {
        brand = link.color.hex;
        this.notes.push(`No variable is named as the brand color, so it is the link color, ${link.variable} (${brand}). Pass a brand color to use another.`);
      }
    }
    if (!brand) {
      const vivid = [...colors].flatMap(([name, v]) => (v[main] && v[main].components[1] > 0.08 ? [`${name} (${v[main].hex})`] : [])).slice(0, 8);
      throw new Error(
        `Found ${this.names.length} variable${this.names.length === 1 ? '' : 's'} but none that is clearly the brand color (looked for names such as "primary", "brand" or "accent"). Pass brandColor to say which it is.${vivid.length ? ` Colors in these files: ${vivid.join(', ')}.` : ''}`,
      );
    }
    // A brand color that was asked for replaces the one in the files.
    if (this.options.brandColor) {
      for (const mode of this.modes) for (const role of ['primary', 'primary-hover']) this.replaced(mode, role, brand);
    }
    const accent = (this.roles.light.get('accent') ?? this.roles.dark.get('accent'))?.color.hex;
    return {
      ...(this.options.name ? { name: this.options.name } : {}),
      ...(this.options.description ? { description: this.options.description } : {}),
      brandColor: brand,
      // Without one of its own, a theme gets no second hue it never had.
      accent: accent ?? brand,
      ...(this.options.style ? { style: this.options.style } : {}),
      ...(this.views.dark ? {} : { darkMode: false }),
    };
  }

  private replaced(mode: Mode, role: string, brand: string): void {
    const found = this.roles[mode].get(role);
    if (!found || found.color.hex === brand) return;
    this.roles[mode].delete(role);
    this.placed.delete(found.variable);
    this.left.set(found.variable, 'you chose another brand color');
  }

  /** Greys the theme does not define take on the tint of those it does. */
  private tint(brief: Brief): void {
    const greys = ['fg', 'fg-muted', 'border', 'surface-muted'].flatMap((r) => this.roles[this.modes[0]!].get(r)?.color ?? []);
    if (!greys.length) return;
    const hue = parseColor(brief.brandColor).components[2];
    const related = greys.filter((g) => g.components[1] < 0.05 && Math.abs(((g.components[2] - hue + 540) % 360) - 180) < 40);
    const chroma = related.reduce((sum, g) => sum + g.components[1], 0) / greys.length;
    brief.neutralTint = Number(Math.min(1, chroma / 0.03).toFixed(2));
  }

  // Scales

  private ramps(ramps: Map<string, Map<string, string>>, colors: Map<string, Partial<Record<Mode, ColorValue>>>): void {
    const taken = new Map<string, string>();
    // A scale whose name says nothing (`blue`) is the primary one when `--primary` points at it.
    const pointers = new Map<string, Map<string, number>>();
    for (const [name, { token }] of this.placed) {
      const role = token.slice('color.'.length);
      const target = SUBJECTS.find((s) => role === s) ?? (/^(?:bg|surface|fg|border)/.test(role) ? 'neutral' : undefined);
      const ref = target && /^var\(\s*(--[\w-]+)\s*\)$/.exec(this.views.light?.raw(name) ?? '')?.[1];
      const stem = ref && rampStep(wordsOf(ref, ref.startsWith(`--${this.prefix}`) ? this.prefix : ''))?.stem;
      if (!stem) continue;
      const counts = pointers.get(target) ?? new Map<string, number>();
      pointers.set(target, counts.set(stem, (counts.get(stem) ?? 0) + 1));
    }
    const claim = (ramp: string, stem: string): void => {
      if (!taken.has(ramp) && ![...taken.values()].includes(stem) && ramps.has(stem)) taken.set(ramp, stem);
    };
    for (const [ramp, counts] of pointers) claim(ramp, [...counts].sort((a, b) => b[1] - a[1])[0]![0]);
    for (const stem of ramps.keys()) {
      const ramp = rampFor(stem);
      if (ramp) claim(ramp, stem);
    }

    const main = this.modes[0]!;
    for (const [stem, steps] of ramps) {
      const ramp = [...taken].find(([, s]) => s === stem)?.[0];
      for (const [step, name] of steps) {
        const value = colors.get(name)![main];
        if (!ramp || !RAMP_STEP.test(step) || !value) {
          this.left.set(name, REASON.ramp);
          continue;
        }
        const token = `palette.${ramp}.${step}`;
        this.overrides[token] = value.hex;
        this.placed.set(name, { variable: name, token, light: value.hex });
      }
    }
  }

  // Type, corners and the rest

  private quantities(names: string[], brief: Brief): void {
    const found = new Map<string, { name: string; q: Quantity }>();
    const fonts: NonNullable<Brief['fonts']> = {};
    const sources: Record<string, string> = {};
    for (const name of names) {
      const words = wordsOf(name, this.prefix.length && name.startsWith(`--${this.prefix}`) ? this.prefix : '');
      const about = topic(words);
      const text = this.read(name, (v) => v);
      if (typeof text === 'string') {
        this.left.set(name, text);
        continue;
      }
      const value = (text.light ?? text.dark)!;
      const family = fontFamily(words);
      const read = readQuantity(value);
      // Design tools leave the unit out where CSS cannot.
      const bare = this.source === 'tokens' && read && !read.unit && read.value && /^(?:radius|font\.size|border)/.test(quantityToken(name, words, 'px') ?? '');
      const q: Quantity | undefined = bare ? { ...read, unit: 'px' } : read;
      if (family && !q && !/^(?:inherit|initial|unset|)$/.test(value)) {
        const stack = value.replace(/\s+/g, ' ');
        const other = this.placed.get(sources[family] ?? '');
        if (other && other.light !== stack) this.left.set(name, `${other.variable} already sets font.family.${family}, to another value`);
        if (other) continue;
        fonts[family] = stack;
        sources[family] = name;
        this.placed.set(name, { variable: name, token: `font.family.${family}`, light: stack });
        continue;
      }
      if (words.join('-') === 'spacing' && q && toPx(q) === SPACE_UNIT) {
        this.placed.set(name, { variable: name, token: 'space.1', light: value });
        continue;
      }
      const token = q && !about && quantityToken(name, words, q.unit);
      if (!token) {
        const readable = q || !(family || quantityToken(name, words, 'px') || quantityToken(name, words, ''));
        this.left.set(name, about ? REASON[about] : readable ? REASON.unknown : REASON.value);
        continue;
      }
      // An `em` depends on where it is used, so only letter-spacing can be one.
      const tracking = token.startsWith('font.tracking');
      const unitless = !q.unit && q.value !== 0 && /^(?:radius|font\.size|border)/.test(token);
      if (unitless || (q.unit === 'em' && !tracking) || (q.value < 0 && !tracking)) this.left.set(name, REASON.value);
      else if (found.has(token)) {
        if (quote(found.get(token)!.q) !== quote(q)) this.left.set(name, `${found.get(token)!.name} already sets ${token}, to another value`);
      } else found.set(token, { name, q });
    }

    if (Object.keys(fonts).length) {
      if (fonts.display && fonts.display === (fonts.sans ?? '')) delete fonts.display;
      brief.fonts = fonts;
    }
    if (this.shadcn && !brief.fonts?.mono && !brief.fonts?.sans) delete brief.fonts;
    const control = found.get('radius.control')?.name;
    this.corners(found, brief);
    this.typeSizes(found, brief);
    const base = resolveLayers(brief).base;
    for (const [token, { name, q }] of found) {
      this.placed.set(name, { variable: name, token: name === control ? 'radius.control' : token, light: quote(q) });
      this.scalar(base, token, q);
    }
  }

  /** Override a token unless it already comes to the same. */
  private scalar(base: Layers['base'], token: string, q: Quantity): void {
    if (token in this.overrides || token === 'radius.none' || token === 'radius.full') return;
    const current = resolveToken(token, [base]).$value;
    const now = typeof current === 'number' ? current : toPx(current as Dimension);
    const next = typeof current === 'number' ? q.value : toPx(q);
    if (Math.abs(now - next) > 0.0005) this.overrides[token] = q.value === 0 && q.unit ? '0' : quote(q);
  }

  /** One radius sets the whole scale; a scale sets its own steps. */
  private corners(found: Map<string, { name: string; q: Quantity }>, brief: Brief): void {
    const steps = ['sm', 'md', 'lg', 'xl'] as const;
    const control = found.get('radius.control');
    const has = steps.filter((s) => found.has(`radius.${s}`));
    const base = resolveLayers(brief).base;
    const set = (step: string, q: Quantity): void => this.scalar(base, `radius.${step}`, q);
    const times = (q: Quantity, n: number): Quantity => ({ ...q, value: Number((q.value * n).toFixed(4)) });

    if (control && toPx(control.q) >= 100) {
      this.overrides['radius.control'] = '{radius.full}';
    } else if (control && this.shadcn) {
      // shadcn's `--radius` is its `lg` corner; cards use `xl`.
      const factor = { sm: 0.6, md: 0.8, lg: 1, xl: 1.4 };
      for (const s of steps) if (!found.has(`radius.${s}`)) set(s, times(control.q, factor[s]));
      this.overrides['radius.control'] = '{radius.lg}';
      this.overrides['radius.surface'] = '{radius.xl}';
    } else if (control) {
      if (!has.length) {
        const factor = { sm: 0.5, md: 1, lg: 1.5, xl: 2 };
        for (const s of steps) set(s, times(control.q, factor[s]));
      }
      let step: (typeof steps)[number] | undefined = has.find((s) => quote(found.get(`radius.${s}`)!.q) === quote(control.q));
      if (!step && !found.has('radius.md')) {
        // Bootstrap's `sm`, plain and `lg`: the plain one is the step in between.
        step = 'md';
        found.set('radius.md', control);
        has.push('md');
      }
      if (step) {
        if (getStyle(brief.style).shape.control !== step) this.overrides['radius.control'] = `{radius.${step}}`;
        found.delete('radius.control');
        this.placed.set(control.name, { variable: control.name, token: 'radius.control', light: quote(control.q) });
      }
    }
    if (has.length && !(control && has.length === 1)) this.keepOrder(steps.map((s) => `radius.${s}`), found, brief, 1.5);
  }

  private typeSizes(found: Map<string, { name: string; q: Quantity }>, brief: Brief): void {
    // Tailwind calls the middle step `base`, most others `md`.
    for (const kind of ['size', 'lineHeight', 'tracking']) {
      const md = found.get(`font.${kind}.md`);
      if (!md) continue;
      found.delete(`font.${kind}.md`);
      if (found.has(`font.${kind}.base`)) this.left.set(md.name, REASON.unknown);
      else found.set(`font.${kind}.base`, md);
    }
    for (const step of TYPE_STEPS) {
      const line = found.get(`font.lineHeight.${step}`);
      if (line?.q.unit) {
        const size = found.get(`font.size.${step}`)?.q;
        if (size) line.q = { value: Number((toPx(line.q) / toPx(size)).toFixed(4)), unit: '' };
        else {
          found.delete(`font.lineHeight.${step}`);
          this.left.set(line.name, REASON.value);
        }
      }
      const tracking = found.get(`font.tracking.${step}`);
      if (tracking && !tracking.q.unit) tracking.q = { ...tracking.q, unit: 'em' };
    }
    const sizes = TYPE_STEPS.map((s) => `font.size.${s}`);
    if (sizes.some((s) => found.has(s))) this.keepOrder(sizes, found, brief, 1.2);
  }

  /** Steps the theme leaves out must not end up smaller than the step below them, or larger than the one above. */
  private keepOrder(paths: string[], found: Map<string, { q: Quantity }>, brief: Brief, ratio: number): void {
    const { base } = resolveLayers(brief, this.overrides);
    const px = paths.map((p) => toPx(found.get(p)?.q ?? (resolveToken(p, [base]).$value as Dimension)));
    const own = paths.map((p) => found.has(p));
    const set = (i: number, value: number): void => {
      px[i] = value;
      this.overrides[paths[i]!] = `${Number((value / 16).toFixed(4))}rem`;
    };
    const first = own.indexOf(true);
    for (let i = first + 1; i < px.length; i++) if (!own[i] && px[i]! <= px[i - 1]!) set(i, px[i - 1]! * ratio);
    for (let i = px.length - 2; i >= 0; i--) if (!own[i] && px[i]! >= px[i + 1]!) set(i, px[i + 1]! / ratio);
  }

  // Overrides for semantic colors

  private colorOverrides(brief: Brief): void {
    const layers = resolveLayers(brief, this.overrides);
    const wanted: Record<Mode, Map<string, string>> = { light: new Map(), dark: new Map() };
    for (const mode of ['light', 'dark'] as const) {
      const layer = mode === 'light' ? layers.light : layers.dark;
      if (layer) wanted[mode] = this.fit(mode, layers, layer);
    }
    for (const role of new Set([...wanted.light.keys(), ...wanted.dark.keys()])) {
      const [light, dark] = [wanted.light.get(role), wanted.dark.get(role)];
      if (light !== undefined && (light === dark || !layers.dark)) this.overrides[`color.${role}`] = light;
      else {
        if (light !== undefined) this.overrides[`light:color.${role}`] = light;
        if (dark !== undefined) this.overrides[`dark:color.${role}`] = dark;
      }
    }
  }

  /** The theme's own colors for one mode, and what the roles it leaves out have to become to go with them. */
  private fit(mode: Mode, layers: Layers, layer: Layers['light']): Map<string, string> {
    const roles = this.roles[mode];
    const scope = [layers.base, layer];
    const out = new Map<string, string>();
    const hex = new Map<string, string>();
    const paletteHex = (path: string): string => (resolveToken(path, scope).$value as ColorValue).hex;
    for (const path of layer.keys()) hex.set(path.slice('color.'.length), paletteHex(path));
    const set = (role: string, value: string): void => {
      const color = isAlias(value) ? paletteHex(aliasPath(value)) : parseColor(value).hex;
      if (colorCss(resolveToken(`color.${role}`, scope).$value as ColorValue) === (isAlias(value) ? color : value)) out.delete(role);
      else out.set(role, value);
      hex.set(role, color);
    };

    for (const [role, { color }] of roles) set(role, colorCss(color));

    // A theme with its own page color and no word on cards or dividers gets them from that color.
    const page = roles.get('bg')?.color;
    if (page && out.has('bg')) {
      const [l, c, h] = page.components;
      const away = l > 0.5 ? -1 : 1;
      if (!roles.has('surface')) set('surface', page.hex);
      if (!roles.has('surface-muted')) set('surface-muted', oklch(l + away * 0.03, c, h).hex);
      if (!roles.has('border')) set('border', oklch(l + away * 0.1, c, h).hex);
    }

    const nearBlack = { value: '{palette.neutral.950}', hex: paletteHex('palette.neutral.950') };
    for (const role of SOLID_ROLES) {
      if (!out.has(role) && !out.has(`on-${role}`)) continue;
      const fill = parseColor(hex.get(role)!);
      if (!roles.has(`on-${role}`)) set(`on-${role}`, textOn(fill.hex, nearBlack).value as string);
      if (!roles.has(`${role}-hover`)) set(`${role}-hover`, hoverOf(fill.components, hex.get(`on-${role}`)!).hex);
    }

    const pairs = contrastPairs();
    const failing = (involves: (pair: (typeof pairs)[number]) => boolean): number =>
      pairs.filter((p) => involves(p) && wcag(hex.get(p[0])!, hex.get(p[1])!) < p[2]).length;
    /** Move a role the theme leaves out to the first candidate its pairs all pass with, or the best there is. */
    const repair = (role: string, candidates: string[]): void => {
      if (roles.has(role)) return;
      const count = (): number => failing(([fg, bg]) => fg === role || bg === role);
      let best = count();
      if (best === 0) return;
      const before = hex.get(role)!;
      let choice: string | undefined;
      for (const c of candidates) {
        hex.set(role, isAlias(c) ? paletteHex(aliasPath(c)) : c);
        const n = count();
        if (n < best) [best, choice] = [n, c];
        if (n === 0) break;
      }
      hex.set(role, before);
      if (choice) set(role, choice);
    };

    if (page) {
      const [l, c, h] = page.components;
      const away = l > 0.5 ? -1 : 1;
      repair('surface-muted', [0.02, 0.01, 0].map((d) => oklch(l + away * d, c, h).hex));
    }
    const rampSteps = (ramp: string, role: string): string[] => {
      const now = parseColor(hex.get(role)!).components[0];
      const at = (path: string): number => (resolveToken(path, scope).$value as ColorValue).components[0];
      return RAMP_STEPS.map((s) => `palette.${ramp}.${s}`)
        .sort((a, b) => Math.abs(at(a) - now) - Math.abs(at(b) - now))
        .map((p) => `{${p}}`);
    };
    for (const role of ['fg', 'fg-muted', 'border-strong']) repair(role, [...rampSteps('neutral', role), '{palette.black}', '{palette.white}']);
    for (const role of SOLID_ROLES) repair(`on-${role}`, ['{palette.white}', '{palette.neutral.950}', '{palette.black}']);
    repair('ring', rampSteps('primary', 'ring'));
    for (const role of SOLID_ROLES) {
      for (const r of [`${role}-text`, `on-${role}-subtle`]) repair(r, [...rampSteps(role, r), '{palette.black}', '{palette.white}']);
    }
    return out;
  }

  // Report

  /** Pairs the theme's own colors fail, grouped by the text or line that is too faint. */
  private problems(brief: Brief): ContrastProblem[] {
    const layers = resolveLayers(brief, this.overrides);
    const out: ContrastProblem[] = [];
    for (const mode of ['light', 'dark'] as const) {
      const layer = mode === 'light' ? layers.light : layers.dark;
      if (!layer) continue;
      const hex = (role: string): string => (resolveToken(`color.${role}`, [layers.base, layer]).$value as ColorValue).hex;
      const pairs = contrastPairs();
      for (const fg of new Set(pairs.map((p) => p[0]))) {
        const own = pairs.filter((p) => p[0] === fg);
        const on = own.filter(([, bg, min]) => wcag(hex(fg), hex(bg)) < min).map(([, bg]) => ({ bg, ratio: Number(wcag(hex(fg), hex(bg)).toFixed(2)) }));
        if (!on.length) continue;
        const min = own[0]![2];
        const key = (role: string): string => (layers.dark ? `${mode}:color.${role}` : `color.${role}`);
        // Text on a fill keeps its color: a slightly deeper button is closer to the theme than black text in place of white.
        const solid = SOLID_ROLES.find((r) => fg === `on-${r}`);
        const moved = nearest(hex(solid ?? fg), (c) => (solid ? wcag(hex(fg), c) >= min : own.every(([, bg]) => wcag(c, hex(bg)) >= min)));
        const fix = moved && (solid ? { [key(solid)]: moved.hex, [key(`${solid}-hover`)]: hoverOf(moved.components, hex(fg)).hex } : { [key(fg)]: moved.hex });
        out.push({ mode, fg, hex: hex(fg), on, min, ...(fix ? { fix } : {}) });
      }
    }
    return out;
  }

  private unplaced(): Unplaced[] {
    const byReason = new Map<string, string[]>();
    for (const [name, reason] of this.left) byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
    return [...byReason].map(([reason, variables]) => ({ reason, variables }));
  }
}

/** The closest lightness of a color that passes a test, hue and chroma kept. */
function nearest(from: string, passes: (hex: string) => boolean): ColorValue | undefined {
  const [l, c, h] = parseColor(from).components;
  for (let d = 0.005; d < 1; d += 0.005) {
    for (const next of [l - d, l + d]) {
      const candidate = next >= 0 && next <= 1 ? oklch(next, c, h) : undefined;
      if (candidate && passes(candidate.hex)) return candidate;
    }
  }
  return undefined;
}

const rampsHave = (ramps: Map<string, unknown>, ramp: string): boolean => [...ramps.keys()].some((stem) => rampFor(stem) === ramp);

/** Work out a brief and overrides from the stylesheets or token files that define a project's theme. */
export function importTheme(files: { file: string; text: string }[], options: ImportOptions = {}): ImportResult {
  const theme = emptyTheme();
  for (const { file, text } of files) if (!TOKEN_FILE.test(file)) readTheme(text, theme, !/\.css$/i.test(file));
  const tokenFiles = files.filter((f) => TOKEN_FILE.test(f.file));
  if (!tokenFiles.length) return fromVariables(theme, files, options);

  const names = readTokens(tokenFiles, theme);
  // People know their tokens by path, not by the variable they stood in for here.
  const say = (text: string): string => text.replace(/--[\w-]+/g, (name) => names.labels.get(name) ?? name);
  const tell = (text: string): string => say(text).replace(/\b([Vv])ariable(s?)\b/g, (_, v: string, s: string) => `${v === 'V' ? 'T' : 't'}oken${s}`);
  try {
    const result = fromVariables(theme, files, options, names);
    return {
      ...result,
      placed: result.placed.map((p) => ({ ...p, variable: say(p.variable) })),
      unplaced: result.unplaced.map((u) => ({ variables: u.variables.map(say), reason: say(u.reason) })),
      notes: result.notes.map(tell),
    };
  } catch (err) {
    throw err instanceof Error ? new Error(tell(err.message)) : err;
  }
}

function fromVariables(theme: ThemeVars, files: { file: string; text: string }[], options: ImportOptions, tokens?: TokenNames): ImportResult {
  const notes: string[] = [...(tokens?.notes ?? [])];
  let { root, light, dark } = theme;
  if (root.size + light.size + dark.size === 0) {
    // Nothing for the page itself: a file with one named theme can still only mean that one.
    const named = [...theme.named];
    if (named.length !== 1) {
      const where = files.map((f) => f.file).join(', ');
      if (tokens) throw new Error(`No design tokens with a value of their own in ${where}. Kaava reads the DTCG format ("$value"), and "value" as Style Dictionary and Tokens Studio write it.`);
      if (named.length) throw new Error(`${where} defines ${named.length} named themes (${named.map(([n]) => n).join(', ')}) and no default one. Import a file that sets one theme on :root.`);
      const elsewhere = theme.imports.length ? ` It imports ${theme.imports.join(', ')}; try that.` : '';
      throw new Error(`No theme variables in ${where}. Kaava reads custom properties set on :root, html, @theme or a dark-mode selector.${elsewhere}`);
    }
    const [name, found] = named[0]!;
    if (found.dark) dark = found.vars;
    else light = found.vars;
    notes.push(`Read the theme under ${name}.`);
  } else if (theme.named.size) {
    notes.push(`Other themes were left out: ${[...theme.named.keys()].join(', ')}. Kaava has one light and one dark theme.`);
  }

  const lightView = new ThemeView([root, light], 'light');
  const darkView = new ThemeView([root, dark], 'dark');
  // Some projects are dark by default, with a light theme on the side or none at all.
  const page = [...root.keys()].find((n) => /^--(?:[\w-]*-)?(?:background|bg|canvas)(?:-(?:color|default|base|body|page))?$/i.test(n));
  const rootIsDark = !!page && dark.size === 0 && (safeColor(new ThemeView([root], 'light'), page)?.components[0] ?? 1) < 0.4;
  const usesBoth = [...root.values(), ...light.values()].some((v) => v.includes('light-dark('));
  const views: Partial<Record<Mode, ThemeView>> = {};
  if (!(rootIsDark && light.size === 0) && (root.size || light.size)) views.light = lightView;
  if (dark.size || rootIsDark || usesBoth) views.dark = darkView;
  if (!views.light) notes.push('These files only define a dark theme, so Kaava generated the light one.');
  if (!views.dark) notes.push('These files define no dark theme, so the system is light-only. Turn on darkMode to have Kaava generate one.');
  if (theme.scoped.size) notes.push(`${theme.scoped.size} variable${theme.scoped.size > 1 ? 's' : ''} set on components or behind conditions ${theme.scoped.size > 1 ? 'were' : 'was'} left alone.`);
  const unread = theme.imports.filter((i) => !files.some((f) => f.file.replaceAll('\\', '/').endsWith(i.replace(/^(?:\.{1,2}\/)+/, ''))));
  if (unread.length) notes.push(`Not read, though imported: ${unread.join(', ')}. Name them too if they hold variables.`);

  const tailwind = files.some((f) => /@theme\b|@import\s+["']tailwindcss/.test(f.text));
  const result = new Importer(views, options, tokens ? 'tokens' : tailwind ? 'tailwind' : 'css', tokens?.skipped ?? new Map()).run();
  return { ...result, notes: [...result.notes, ...notes] };
}

function safeColor(view: ThemeView, name: string): ColorValue | undefined {
  try {
    return readColor(view.value(name));
  } catch (err) {
    if (err instanceof Unreadable) return undefined;
    throw err;
  }
}
