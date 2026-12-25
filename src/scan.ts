import { converter } from 'culori';
import { SOLID_ROLES } from './audit.js';
import { MUI_COLORS, muiVar } from './emit/mui.js';
import { SHADCN_COLORS } from './emit/shadcn.js';
import { cssVar, tailwindVar } from './emit/names.js';
import { readCssColor } from './engine/color.js';
import { SPACE_UNIT } from './engine/scales.js';
import { layersOf, type KaavaSystem, type Layers } from './engine/resolve.js';
import type { EmitTarget } from './schema.js';
import { SHADOW_LEVELS, SPACE_STEPS, TYPE_STEPS } from './style.js';
import { resolveToken, type ColorValue, type Dimension, type ShadowLayer } from './tokens.js';

/**
 * Finds design values written by hand where a token belongs. It reads source text with a handful of
 * patterns rather than a parser per language, so it is tuned to stay quiet when unsure: it looks at
 * properties and utilities that tokens cover, and leaves layout sizes, calc() and media queries alone.
 */

export const SCAN_KINDS = ['color', 'font size', 'spacing', 'radius', 'shadow'] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

export interface HardCoded {
  line: number;
  column: number;
  kind: ScanKind;
  /** The code as written, e.g. `#3b82f6` or `p-[13px]`. */
  found: string;
  /** What to write instead, in the vocabulary the project emits. Missing when no token does this job. */
  suggestion?: string;
  /** `exact`: the token has this value. `close`: hard to tell apart. `far`: the nearest is visibly different. */
  match: 'exact' | 'close' | 'far';
  /** Value of the suggested token, when it differs from what was found. */
  tokenValue?: string;
  /** Set when the token matches in the dark theme rather than the light one. */
  dark?: boolean;
  /** The generated variable this declaration overrides. It should go, not get another value. */
  redefines?: string;
}

type ColorContext = 'text' | 'background' | 'border' | 'any';

interface Suggestion {
  /** A token path, or none when nothing in the system fits. */
  path?: string;
  match: HardCoded['match'];
  tokenValue?: string;
  dark?: boolean;
}

/** How the project refers to tokens, which depends on the files it emits. */
interface Vocabulary {
  kinds: ReadonlySet<ScanKind>;
  /** The value to use in a stylesheet; undefined when the emitted files do not carry the token. */
  css: (path: string) => string | undefined;
  /** A Tailwind class, given the prefix of the one it replaces (`bg`, `px`, `rounded-t`). */
  utility: (prefix: string, path: string) => string | undefined;
  /** Palette names that belong to the system, not to Tailwind's defaults. */
  ownPalettes: ReadonlySet<string>;
  /** Whether an emitted file declares this custom property. */
  declares: (variable: string) => boolean;
}

function vocabulary(targets: readonly EmitTarget[], layers: Layers): Vocabulary {
  const tailwind = targets.includes('tailwind');
  const properties = targets.includes('css') || targets.includes('scss');
  const shadcn = targets.includes('shadcn');
  const mui = targets.includes('mui');
  const shadcnName = (path: string): string | undefined => SHADCN_COLORS.find(([, role]) => role === path)?.[0];
  const muiName = (path: string): string | undefined => {
    const entry = MUI_COLORS.find(([, role]) => role === path)?.[0];
    return entry && muiVar(entry);
  };
  // A component library's theme alone names colors and one radius; there is no token to suggest for the rest.
  const colorsOnly = (shadcn || mui) && !tailwind && !properties;

  const css = (path: string): string | undefined => {
    if (properties || (!tailwind && !shadcn && !mui)) return `var(${cssVar(path)})`;
    if (!tailwind) {
      const name = shadcn ? shadcnName(path) && `--${shadcnName(path)}` : muiName(path);
      return name && `var(${name})`;
    }
    const variable = tailwindVar(path);
    return variable ? `var(${variable})` : `calc(var(--spacing) * ${path.split('.')[1]})`;
  };
  const utility = (prefix: string, path: string): string | undefined => {
    if (tailwind) return `${prefix}-${path.split('.').at(-1)}`;
    if (shadcn && path.startsWith('color.')) {
      const name = shadcnName(path);
      return name && `${prefix}-${name}`;
    }
    const value = css(path);
    // `text-[…]` is a color or a size; Tailwind needs a hint to tell which a variable holds.
    return value && `${prefix}-[${path.startsWith('font.size.') ? 'length:' : ''}${value}]`;
  };
  const declared = new Set<string>();
  for (const path of [...layers.base.keys(), ...layers.light.keys()]) {
    if (properties) declared.add(cssVar(path));
    if (tailwind) declared.add(tailwindVar(path) ?? '--spacing');
  }
  if (shadcn) for (const [name] of SHADCN_COLORS) declared.add(`--${name}`).add(`--color-${name}`);
  if (mui) for (const [entry] of MUI_COLORS) declared.add(muiVar(entry));
  return {
    kinds: new Set(colorsOnly ? ['color'] : SCAN_KINDS),
    css,
    utility,
    ownPalettes: new Set(tailwind ? ['neutral'] : []),
    declares: (variable) => declared.has(variable),
  };
}

const toOklab = converter('oklab');
/** OKLab distance up to which two colors read as the same one: a neighboring shade, not another color. */
const CLOSE_COLOR = 0.06;

const ROLES: Record<ColorContext, string[]> = {
  text: ['fg', 'fg-muted', ...SOLID_ROLES.map((r) => `${r}-text`), ...SOLID_ROLES.map((r) => `on-${r}`), ...SOLID_ROLES.map((r) => `on-${r}-subtle`)],
  background: ['surface', 'bg', 'surface-muted', ...SOLID_ROLES, ...SOLID_ROLES.map((r) => `${r}-hover`), ...SOLID_ROLES.map((r) => `${r}-subtle`)],
  border: ['border', 'border-strong', 'ring', ...SOLID_ROLES],
  any: [],
};
ROLES.any = [...SOLID_ROLES, ...new Set([...ROLES.background, ...ROLES.text, ...ROLES.border])];

const toPx = (d: Dimension): number => (d.unit === 'px' ? d.value : d.value * 16);

interface ColorCandidate {
  path: string;
  hex: string;
  dark: boolean;
  l: number;
  a: number;
  b: number;
}

/** Nearest tokens to raw values, limited to what the vocabulary can name. */
class Matcher {
  constructor(
    private readonly layers: Layers,
    private readonly names: Vocabulary,
  ) {}

  /** Converted once per context: a project holds thousands of colors to compare them with. */
  private readonly candidates: Partial<Record<ColorContext, ColorCandidate[]>> = {};

  private colorCandidates(context: ColorContext): ColorCandidate[] {
    const out: ColorCandidate[] = [];
    for (const layer of [this.layers.light, this.layers.dark]) {
      if (!layer) continue;
      for (const role of ROLES[context]) {
        const path = `color.${role}`;
        if (!layer.has(path) || !this.names.css(path)) continue;
        const { hex } = resolveToken(path, [this.layers.base, layer]).$value as ColorValue;
        const { l, a, b } = toOklab(hex)!;
        out.push({ path, hex, dark: layer === this.layers.dark, l, a, b });
      }
    }
    return out;
  }

  color(value: ColorValue, context: ColorContext): Suggestion {
    const lab = toOklab(value.hex)!;
    let best: (ColorCandidate & { distance: number }) | undefined;
    for (const candidate of (this.candidates[context] ??= this.colorCandidates(context))) {
      const { hex, l, a, b } = candidate;
      const distance = hex === value.hex ? 0 : Math.hypot(l - lab.l, a - lab.a, b - lab.b);
      if (!best || distance < best.distance) best = { ...candidate, distance };
    }
    if (!best) return { match: 'far' };
    const { path, hex, distance, dark } = best;
    if (distance === 0) return { path, match: 'exact', dark };
    return { path, match: distance <= CLOSE_COLOR ? 'close' : 'far', tokenValue: hex, dark };
  }

  size(px: number, paths: string[]): Suggestion {
    let best: { path: string; px: number } | undefined;
    for (const path of paths) {
      if (!this.names.css(path)) continue;
      const value = toPx(resolveToken(path, [this.layers.base]).$value as Dimension);
      if (!best || Math.abs(value - px) < Math.abs(best.px - px)) best = { path, px: value };
    }
    if (!best) return { match: 'far' };
    const off = Math.abs(best.px - px);
    if (off < 0.05) return { path: best.path, match: 'exact' };
    return { path: best.path, match: off <= Math.max(1, px * 0.1) ? 'close' : 'far', tokenValue: `${Number(best.px.toFixed(2))}px` };
  }

  /** Shadows are compared by their widest blur, which is what sets how high something seems to float. */
  shadow(blur: number): Suggestion {
    let best: { path: string; blur: number } | undefined;
    for (const level of SHADOW_LEVELS) {
      const layers = resolveToken(`shadow.${level}`, [this.layers.base]).$value as ShadowLayer[];
      if (layers.every((l) => (l.color.alpha ?? 1) === 0)) continue;
      const value = Math.max(...layers.map((l) => toPx(l.blur)));
      if (!best || Math.abs(value - blur) < Math.abs(best.blur - blur)) best = { path: `shadow.${level}`, blur: value };
    }
    return best ? { path: best.path, match: 'far' } : { match: 'far' };
  }
}

const SIZE_PATHS: Record<'font size' | 'spacing' | 'radius', string[]> = {
  'font size': TYPE_STEPS.map((s) => `font.size.${s}`),
  spacing: SPACE_STEPS.filter((s) => s > 0).map((s) => `space.${s}`),
  radius: ['sm', 'md', 'lg', 'xl', 'full'].map((s) => `radius.${s}`),
};

/** Hairline gaps and corners are drawing detail, not rhythm; no spacing or radius scale has a step for them. */
const HAIRLINE = 2;

const COLOR_FUNCTION = String.raw`(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()]*\)`;
const COLOR = new RegExp(String.raw`#[0-9a-fA-F]{3,8}(?![\w-])|\b${COLOR_FUNCTION}`, 'g');
const LENGTH = /(?<![\w.#-])(-?)(\d*\.?\d+)(px|rem)(?![\w%])/g;

const COLOR_PROPERTY = /color|background|^border|^outline|fill|stroke|shadow|^column-rule|decoration/;
const SPACING_PROPERTY = /^(?:margin|padding)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?$|^(?:grid-)?(?:row-|column-)?gap$/;
const RADIUS_PROPERTY = /^border(?:-[a-z]+)*-radius$/;
/** In a mask only opacity counts, and motion values hold no colors. */
const COLORLESS_PROPERTY = /mask|^(?:content|animation|transition|will-change|font|grid)/;

function contextOf(property: string): ColorContext {
  const p = property.toLowerCase();
  if (/background|bg|surface/.test(p)) return 'background';
  if (/border|outline|stroke|divide|ring|rule/.test(p)) return 'border';
  if (/^color$|text|foreground|fg|caret/.test(p)) return 'text';
  return 'any';
}

const spaces = (s: string): string => s.replace(/[^\n]/g, ' ');
const kebab = (s: string): string => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/**
 * Blank out blocks, in one pass over the text. `open` finds where a block starts; `end` returns the offset just
 * past it, or -1 for one that never closes, after which no more are looked for: a regular expression would
 * search the rest of the file again from every opening.
 */
function withoutBlocks(text: string, open: RegExp, end: (start: number, opening: RegExpExecArray) => number): string {
  const find = new RegExp(open.source, open.flags.includes('g') ? open.flags : `${open.flags}g`);
  let out = '';
  let done = 0;
  for (let m = find.exec(text); m; m = find.exec(text)) {
    const past = end(m.index + m[0].length, m);
    if (past < 0) break;
    out += text.slice(done, m.index) + spaces(text.slice(m.index, past));
    done = find.lastIndex = past;
  }
  return out + text.slice(done);
}

/** For `withoutBlocks`: the block runs to the next `close`. */
const until = (text: string, close: string) => (start: number): number => {
  const at = text.indexOf(close, start);
  return at < 0 ? -1 : at + close.length;
};

/** Index just past the bracket that closes the one at `open`, or the end of the text. */
function closing(text: string, open: number, [left, right]: [string, string]): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === left) depth++;
    else if (text[i] === right && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Blank out `var(…)`, fallback included: whoever wrote it is already using a token. */
function withoutVars(value: string): string {
  let out = value;
  for (let at = out.indexOf('var('); at >= 0; at = out.indexOf('var(', at + 1)) {
    const end = closing(out, at + 3, ['(', ')']);
    out = out.slice(0, at) + spaces(out.slice(at, end)) + out.slice(end);
  }
  return out;
}

export const CSS_FILE = /\.(?:css|scss|less|pcss|postcss)$/i;
const MARKUP_FILE = /\.(?:html?|vue|svelte|astro)$/i;
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/i;

export const isScannable = (file: string): boolean => CSS_FILE.test(file) || MARKUP_FILE.test(file) || SCRIPT_FILE.test(file);

const COLOR_UTILITIES = 'bg|text|border(?:-[xytrblse])?|ring|ring-offset|outline|fill|stroke|decoration|accent|caret|divide|from|via|to|placeholder|shadow';
const ARBITRARY = /(?<![\w-])(-?)([a-z]+(?:-[a-z]+)*)-\[([^[\]\s'"`]+)\](?:\/[\w.[\]%]+)?/g;
const TAILWIND_GREYS = ['slate', 'gray', 'zinc', 'neutral', 'stone'];
/** Which role a hue from Tailwind's default palette most likely stands for. Anything else reads as the brand. */
const TAILWIND_HUES: Record<string, string> = {
  red: 'danger', rose: 'danger', green: 'success', emerald: 'success', amber: 'warning', yellow: 'warning', orange: 'warning',
};
const TAILWIND_COLORS = [...TAILWIND_GREYS, ...Object.keys(TAILWIND_HUES), 'lime', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink'];
const DEFAULT_PALETTE = new RegExp(String.raw`(?<![\w-])(${COLOR_UTILITIES})-(?:(${TAILWIND_COLORS.join('|')})-(50|[1-9]00|950)|(white|black))(\/[\w.[\]%]+)?(?![\w/-])`, 'g');
const SPACING_UTILITY = /^(?:[pm][xytrblse]?|gap(?:-[xy])?|space-[xy])$/;
const RADIUS_UTILITY = /^rounded(?:-[a-z]{1,2})?$/;
const COLOR_UTILITY = new RegExp(`^(?:${COLOR_UTILITIES})$`);

export interface Scanner {
  /** Hard-coded values in one file, in reading order. */
  scan: (file: string, text: string) => HardCoded[];
  /** What is looked for: only what the emitted files have tokens for. */
  kinds: ReadonlySet<ScanKind>;
}

export function createScanner(system: KaavaSystem): Scanner {
  const layers = layersOf(system);
  const names = vocabulary(system.emit?.targets ?? [], layers);
  const matcher = new Matcher(layers, names);
  return { kinds: names.kinds, scan: (file, text) => new FileScan(text, names, matcher).run(file) };
}

/** A comment opening, but not the `/*` in a glob such as 'src/*.ts'. */
const SCRIPT_COMMENT = /(?<![\w*'"`./@])\/\*/;

type Finding = Omit<HardCoded, 'line' | 'column'> & { at: number };

/** Everything below works on copies of the file in which handled or irrelevant parts are blanked, so offsets stay true. */
class FileScan {
  private readonly findings: Finding[] = [];
  /** The generated variable the declaration being read overrides, if any. */
  private redefines: string | undefined;

  constructor(
    private readonly source: string,
    private readonly names: Vocabulary,
    private readonly matcher: Matcher,
  ) {}

  run(file: string): HardCoded[] {
    if (this.source.includes('kaava-ignore-file')) return [];
    if (CSS_FILE.test(file)) this.stylesheet(this.source, 0, !/\.css$/i.test(file));
    else this.markup(this.source);
    return this.located();
  }

  private add(at: number, kind: ScanKind, found: string, s: Suggestion, write: (path: string) => string | undefined): void {
    if (!this.names.kinds.has(kind)) return;
    const suggestion = s.path && write(s.path);
    this.findings.push({
      at,
      kind,
      found: found.replace(/\s+/g, ' ').trim(),
      match: s.match,
      ...(this.redefines
        ? { redefines: this.redefines }
        : suggestion && { suggestion, ...(s.tokenValue ? { tokenValue: s.tokenValue } : {}), ...(s.dark ? { dark: true } : {}) }),
    });
  }

  /** Line numbers, minus the lines a comment says to skip. */
  private located(): HardCoded[] {
    const lines = this.source.split('\n');
    const skipped = (i: number): boolean =>
      !!lines[i]?.includes('kaava-ignore') || (!!lines[i - 1]?.includes('kaava-ignore') && /^\s*(?:\/\/|\/\*|<!--|\{\s*\/\*)/.test(lines[i - 1]!));
    const out: HardCoded[] = [];
    let line = 0;
    let start = 0;
    for (const { at, ...finding } of this.findings.sort((a, b) => a.at - b.at)) {
      while (line < lines.length - 1 && start + lines[line]!.length < at) start += lines[line++]!.length + 1;
      if (!skipped(line)) out.push({ line: line + 1, column: at - start + 1, ...finding });
    }
    return out;
  }

  // Stylesheets

  private stylesheet(css: string, base: number, lineComments: boolean): void {
    let text = withoutBlocks(css, /\/\*/, until(css, '*/'));
    if (lineComments) text = text.replace(/(?<!:)\/\/.*/g, spaces);
    text = text.replace(/\burl\([^)]*\)|"[^"\n]*"|'[^'\n]*'/g, spaces);
    for (const apply of text.matchAll(/@apply[^;}]*/g)) this.utilities(apply[0], base + apply.index);
    // A selector such as `a:hover {` looks like a declaration until its brace.
    for (const m of text.matchAll(/(?<=^|[{};\s(])((?:--|\$|@|-)?[a-zA-Z][\w-]*)\s*:([^;{}]*)/g)) {
      const end = m.index + m[0].length;
      if (text[end] === '{') continue;
      this.redefines = this.names.declares(m[1]!) ? m[1] : undefined;
      this.declaration(m[1]!, m[2]!, base + end - m[2]!.length);
      this.redefines = undefined;
    }
  }

  private declaration(property: string, raw: string, at: number, write: (path: string) => string | undefined = this.names.css): void {
    const p = property.toLowerCase();
    const isVariable = /^(?:--|\$|@)/.test(p);
    const value = withoutVars(raw);
    const lead = value.length - value.trimStart().length;

    if (p === 'box-shadow' || (isVariable && p.includes('shadow'))) {
      const blur = elevation(value);
      if (blur !== undefined) {
        this.add(at + lead, 'shadow', value, this.matcher.shadow(blur), write);
        return;
      }
    }
    if (!COLORLESS_PROPERTY.test(p)) this.colors(value, at, contextOf(p), write, isVariable ? 'alone' : COLOR_PROPERTY.test(p));

    if (isVariable || /\b(?:calc|clamp|min|max)\(/.test(value)) return;
    const kind = p === 'font-size' || p === 'font' ? 'font size' : SPACING_PROPERTY.test(p) ? 'spacing' : RADIUS_PROPERTY.test(p) ? 'radius' : undefined;
    if (!kind) return;
    for (const m of value.matchAll(LENGTH)) {
      this.length(kind, m, at + m.index, m[0], (path, negative) => {
        const token = write(path);
        return token && negative ? `calc(${token} * -1)` : token;
      });
      if (p === 'font') break; // `font: 14px/20px …`: only the first length is the size.
    }
  }

  private length(kind: 'font size' | 'spacing' | 'radius', [, sign, digits, unit]: RegExpMatchArray | string[], at: number, found: string, write: (path: string, negative: boolean) => string | undefined): void {
    const px = Number(digits) * (unit === 'rem' ? 16 : 1);
    if (px === 0 || (kind !== 'font size' && px <= HAIRLINE)) return;
    this.add(at, kind, found, this.matcher.size(px, SIZE_PATHS[kind]), (path) => write(path, sign === '-'));
  }

  /** `named`: whether color names count too, always or only when the name is the whole value. */
  private colors(value: string, at: number, context: ColorContext, write: (path: string) => string | undefined, named: boolean | 'alone' = false): void {
    for (const m of value.matchAll(COLOR)) this.color(m[0], at + m.index, context, write);
    if (!named) return;
    const words = named === 'alone' ? /^\s*([a-z]{3,})\s*$/gi : /(?<![\w#$@.-])([a-z]{3,})(?![\w(.-])/gi;
    for (const m of value.replace(COLOR, spaces).matchAll(words)) {
      const name = m[1]!;
      if (name.toLowerCase() !== 'transparent' && readCssColor(name)) this.color(name, at + m.index + m[0].indexOf(name), context, write);
    }
  }

  private color(text: string, at: number, context: ColorContext, write: (path: string) => string | undefined): void {
    const value = readColor(text);
    if (!value || isScrim(value)) return;
    const percent = Math.round((value.alpha ?? 1) * 100);
    this.add(at, 'color', text, this.matcher.color(value, context), (path) => {
      const token = write(path);
      return token && percent < 100 ? `color-mix(in oklab, ${token} ${percent}%, transparent)` : token;
    });
  }

  // Markup and scripts

  private markup(source: string): void {
    let text = withoutBlocks(source, /<!--/, until(source, '-->'));
    text = withoutBlocks(text, SCRIPT_COMMENT, until(text, '*/')).replace(/(^|\s)\/\/.*/gm, spaces);
    // A theme-color meta tag cannot read a variable.
    text = text.replace(/<meta\b[^<>]{0,200}theme-color[^<>]{0,200}>|\bthemeColor\s*:.*/g, spaces);
    const styled = text;
    text = withoutBlocks(styled, /<style\b[^<>]{0,200}>/, (start) => {
      const end = styled.indexOf('</style', start);
      if (end >= 0) this.stylesheet(styled.slice(start, end), start, true);
      return end;
    });
    text = this.cssInJs(text);
    text = text.replace(/(\sstyle=)("[^"{]*"|'[^'{]*')/g, (_, name: string, body: string, at: number) => {
      this.stylesheet(body.slice(1, -1), at + name.length + 1, true);
      return spaces(name + body);
    });
    text = this.styleObjects(text);
    this.utilities(text, 0);
    this.literals(text.replace(ARBITRARY, spaces));
  }

  /** styled-components, Emotion and the like: the template is a stylesheet with holes. */
  private cssInJs(text: string): string {
    return withoutBlocks(text, /\b(?:styled\b[^`;\n]{1,200}|css|createGlobalStyle|keyframes)(?:<[^`>]{0,200}>)?`/, (start) => {
      let end = start;
      let css = '';
      while (end < text.length && text[end] !== '`') {
        const next = text.startsWith('${', end) ? closing(text, end + 1, ['{', '}']) : end + (text[end] === '\\' ? 2 : 1);
        css += next - end > 1 ? spaces(text.slice(end, next)) : text[end];
        end = next;
      }
      this.stylesheet(css, start, true);
      return Math.min(end + 1, text.length);
    });
  }

  /** `style={{ … }}` in JSX and `:style="{ … }"` in Vue. A bare number is a pixel length there. */
  private styleObjects(text: string): string {
    return withoutBlocks(text, /\bstyle=(?:\{\s*|["']\s*)\{/, (start) => {
      const open = start - 1;
      const end = closing(text, open, ['{', '}']);
      for (const d of text.slice(open, end).matchAll(/(?<=[{,\s])(["']?)([a-zA-Z][\w-]*)\1\s*:\s*(?:'([^'\n]*)'|"([^"\n]*)"|(-?\d*\.?\d+)(?=[\s,}]))/g)) {
        const property = kebab(d[2]!);
        const quoted = d[3] ?? d[4];
        const at = open + d.index + d[0].length - (quoted ?? d[5]!).length - (quoted === undefined ? 0 : 1);
        if (quoted !== undefined) this.declaration(property, quoted, at);
        else if (property === 'font-size' || SPACING_PROPERTY.test(property) || RADIUS_PROPERTY.test(property)) this.declaration(property, `${d[5]}px`, at);
      }
      return end;
    });
  }

  private utilities(text: string, base: number): void {
    for (const m of text.matchAll(ARBITRARY)) {
      const [whole, minus, prefix, inner] = m as unknown as [string, string, string, string];
      const at = base + m.index;
      const value = inner.replace(/^(?:color|length):/, '').replaceAll('_', ' ');
      const opacity = /\/[^/]*$/.exec(whole.slice(whole.indexOf(']') + 1))?.[0] ?? '';
      if (COLOR_UTILITY.test(prefix)) {
        const color = new RegExp(`^(?:#[0-9a-fA-F]{3,8}|${COLOR_FUNCTION})$`).test(value) ? readColor(value) : undefined;
        if (color) {
          if (isScrim(color)) continue;
          const alpha = opacity || (color.alpha !== undefined && color.alpha < 1 ? `/${Math.round(color.alpha * 100)}` : '');
          const context = prefix === 'text' ? 'text' : prefix === 'bg' ? 'background' : /^(?:border|ring|outline|divide)/.test(prefix) ? 'border' : 'any';
          this.add(at, 'color', whole, this.matcher.color(color, context), (path) => {
            const utility = this.names.utility(prefix, path);
            return utility && utility + alpha;
          });
          continue;
        }
      }
      if (prefix === 'shadow') {
        const blur = elevation(value);
        if (blur !== undefined) this.add(at, 'shadow', whole, this.matcher.shadow(blur), (path) => this.names.utility('shadow', path));
        continue;
      }
      const kind = prefix === 'text' ? 'font size' : SPACING_UTILITY.test(prefix) ? 'spacing' : RADIUS_UTILITY.test(prefix) ? 'radius' : undefined;
      const length = kind && /^(-?)(\d*\.?\d+)(px|rem)$/.exec(value);
      if (length) this.length(kind, length, at, whole, (path, negative) => {
        const utility = this.names.utility(prefix, path);
        return utility && (negative || minus ? `-${utility}` : utility);
      });
    }
    this.defaultPalette(text, base);
  }

  /** `bg-blue-500` is as hard-coded as a hex value: it is Tailwind's blue, not the system's. */
  private defaultPalette(text: string, base: number): void {
    for (const m of text.matchAll(DEFAULT_PALETTE)) {
      const [whole, prefix, hue, step, plain, opacity] = m as unknown as [string, string, string?, string?, string?, string?];
      if (hue && this.names.ownPalettes.has(hue)) continue;
      if (plain && opacity) continue; // A scrim, such as bg-black/50.
      const context = prefix === 'text' ? 'text' : prefix === 'bg' ? 'background' : prefix.startsWith('border') || prefix === 'divide' ? 'border' : 'any';
      let role: string;
      if (plain) {
        if (context === 'any') continue;
        role = context === 'text' ? (plain === 'white' ? 'on-primary' : 'fg') : context === 'border' ? 'border' : plain === 'white' ? 'surface' : 'fg';
      } else if (TAILWIND_GREYS.includes(hue!)) {
        const middle = Number(step) >= 300 && Number(step) <= 600;
        role = context === 'text' ? (middle ? 'fg-muted' : 'fg') : context === 'background' ? 'surface-muted' : 'border';
      } else {
        const solid = TAILWIND_HUES[hue!] ?? 'primary';
        role = context === 'text' ? `${solid}-text` : context === 'background' && (Number(step) < 300 || Number(step) > 800) ? `${solid}-subtle` : solid;
      }
      this.add(base + m.index, 'color', whole, { path: `color.${role}`, match: 'far' }, (path) => {
        const utility = this.names.utility(prefix, path);
        return utility && utility + (opacity ?? '');
      });
    }
  }

  /** Colors in the rest of the code: `fill="#fff"`, `const line = '#4f46e5'`, `ctx.fillStyle = 'rgb(…)'`. */
  private literals(text: string): void {
    for (const m of text.matchAll(COLOR)) {
      const before = text.slice(Math.max(0, m.index - 60), m.index);
      const key = /([\w-]+)["']?\s*[:=]\s*\{?\s*["'`]$/.exec(before)?.[1] ?? '';
      if (m[0].startsWith('#')) {
        // `#add` and `#decade` are ids and anchors as easily as colors: take whole strings only, and short ones only where a color is due.
        const quote = text[m.index - 1];
        if (!quote || !/["'`]/.test(quote) || text[m.index + m[0].length] !== quote) continue;
        if (/^(?:href|to|id|selector|target)$/i.test(key) || /(?:querySelector(?:All)?|closest|matches|\$)\(\s*["'`]$/.test(before)) continue;
        if (m[0].length < 7 && !/\d/.test(m[0]) && !/colou?r|fill|stroke|background|bg|border|shadow|accent/i.test(key)) continue;
      }
      this.color(m[0], m.index, contextOf(kebab(key)), this.names.css);
    }
  }
}

function readColor(text: string): ColorValue | undefined {
  const value = readCssColor(text);
  return value?.alpha === 0 ? undefined : value;
}

/** See-through black or white darkens or lightens whatever is under it, in either theme. No token does that job. */
const isScrim = (c: ColorValue): boolean => (c.alpha ?? 1) < 1 && (c.hex === '#000000' || c.hex === '#ffffff');

/** Widest blur of a drop shadow, or undefined for a ring or an inset line, which are borders by other means. */
function elevation(value: string): number | undefined {
  let widest: number | undefined;
  for (const layer of value.replace(COLOR, ' ').split(',')) {
    if (/\binset\b/.test(layer)) continue;
    const lengths = [...layer.matchAll(/(?<![\w.-])-?(\d*\.?\d+)(px|rem)?(?![\w.%])/g)].map((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1));
    if ((lengths[2] ?? 0) > 0) widest = Math.max(widest ?? 0, lengths[2]!);
  }
  return widest;
}

export interface ScannedFile {
  file: string;
  findings: HardCoded[];
}

/** One line per value, grouped by file, after a summary line that says whether anything was found. */
export function scanReport(files: ScannedFile[], kinds: ReadonlySet<ScanKind>, limit: number): string {
  const hits = files.filter((f) => f.findings.length > 0);
  const all = hits.flatMap((f) => f.findings);
  const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
  const checked = plural(files.length, 'file');
  const note = kinds.size < SCAN_KINDS.length ? ['Only colors were checked: the emitted theme has no tokens to suggest for type, spacing or shadows. Emit "tailwind" or "css" as well to check those.'] : [];
  if (all.length === 0) return [`No hard-coded values in ${checked}.`, ...note].join('\n');

  const counts = SCAN_KINDS.map((k) => [k, all.filter((f) => f.kind === k).length] as const).filter(([, n]) => n > 0);
  const lines = [`Found ${plural(all.length, 'hard-coded value')} in ${hits.length} of ${checked}: ${counts.map(([k, n]) => `${n} ${k}`).join(', ')}.`, ...note];
  let left = limit;
  for (const { file, findings } of hits) {
    if (left <= 0) break;
    lines.push('', file);
    for (const f of findings.slice(0, left)) lines.push(`  ${f.line}:${f.column}  ${clip(f.found)}  ->  ${advice(f)}`);
    left -= findings.length;
  }
  if (all.length > limit) lines.push('', `… and ${all.length - limit} more.`);
  lines.push('', 'A suggestion without a remark has the same value. For the others, pick the token by its role, not by the nearest number. Mark a deliberate exception with a kaava-ignore comment on the line or the line above.');
  return lines.join('\n');
}

const clip = (s: string): string => (s.length > 60 ? `${s.slice(0, 59)}…` : s);

function advice(f: HardCoded): string {
  if (f.redefines) return `remove it: overrides the generated ${f.redefines}`;
  if (!f.suggestion) return `no ${f.kind} token fits`;
  const dark = f.dark ? ' in the dark theme' : '';
  if (f.match === 'exact') return dark ? `${f.suggestion}  (same${dark})` : f.suggestion;
  const value = f.tokenValue ? `, ${f.tokenValue}${dark}` : '';
  return f.match === 'close' ? `${f.suggestion}  (close${value})` : `${f.suggestion}  (nearest${value}; not the same)`;
}
