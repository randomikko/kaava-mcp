import { readCssColor } from '../engine/color.js';
import type { ColorValue } from '../tokens.js';

/**
 * Reads the custom properties a stylesheet declares for the whole page, and what they come to in light and dark.
 * It follows selectors, at-rules and `var()` chains, not the full cascade: later declarations win.
 */

export type Mode = 'light' | 'dark';
type Vars = Map<string, string>;

export interface ThemeVars {
  /** Declared for every theme: `:root`, `html`, `@theme`. */
  root: Vars;
  light: Vars;
  dark: Vars;
  /** Themes under a name of their own, such as `[data-theme="corporate"]` or a daisyUI theme block. */
  named: Map<string, { vars: Vars; dark: boolean }>;
  /** Variables set on components or behind conditions such as a width; import leaves those alone. */
  scoped: Set<string>;
  /** Relative stylesheets this one imports. */
  imports: string[];
}

export const emptyTheme = (): ThemeVars => ({ root: new Map(), light: new Map(), dark: new Map(), named: new Map(), scoped: new Set(), imports: [] });

/** What a selector or at-rule says about where its declarations apply. */
type Where = { kind: 'root' | Mode } | { kind: 'named'; name: string } | { kind: 'scoped' } | { kind: 'through' };

const THEME_WORD = /^(?:(?:theme|mode|scheme)-?)?(light|dark)(?:-?(?:theme|mode|scheme))?$/i;

/** One selector of a list, e.g. `:root`, `.dark`, `html[data-theme="dark"]`. */
function selectorWhere(selector: string): Where {
  const unwrapped = selector.replace(/^&/, '').replace(/^:(?:where|is)\((.*)\)$/s, '$1').trim();
  let mode: Mode | undefined;
  let name: string | undefined;
  let conditional = false;
  const rest = unwrapped
    .replace(/:not\([^()]*\)/g, '')
    .replace(/\[\s*([\w-]+)\s*[~|^$*]?=\s*(["']?)([^"'\]]*)\2\s*(?:[is]\s*)?\]/g, (all: string, attribute: string, _quote, value: string) => {
      const word = THEME_WORD.exec(value.trim())?.[1]?.toLowerCase() as Mode | undefined;
      if (word) mode = word;
      else if (/theme|mode|scheme/i.test(attribute)) name = all;
      else conditional = true;
      return '';
    })
    .replace(/\.([\w-]+)/g, (all: string, value: string) => {
      const word = THEME_WORD.exec(value)?.[1]?.toLowerCase() as Mode | undefined;
      if (word) mode = word;
      else if (/theme/i.test(value)) name = all;
      else conditional = true;
      return '';
    })
    .replace(/:has\(.*\)$/s, () => {
      conditional = true;
      return '';
    });
  if (!/^(?::root|:host|html|body|\*)*$/.test(rest) || conditional) return { kind: 'scoped' };
  if (name) return mode ? { kind: 'scoped' } : { kind: 'named', name };
  if (mode) return { kind: mode };
  return rest ? { kind: 'root' } : { kind: 'scoped' };
}

function preludeWhere(prelude: string): Where {
  const text = prelude.trim();
  const at = /^@([\w-]+)\s*(.*)$/s.exec(text);
  if (at) {
    const [, rule, query] = at as unknown as [string, string, string];
    if (rule === 'theme') return { kind: 'root' };
    if (rule === 'layer') return { kind: 'through' };
    if (rule === 'variant' && query.trim() === 'dark') return { kind: 'dark' };
    if (rule === 'plugin') return /daisyui\/theme/.test(query) ? { kind: 'named', name: '@plugin "daisyui/theme"' } : { kind: 'scoped' };
    const scheme = rule === 'media' ? /^\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)$/.exec(query.trim()) : null;
    return scheme ? { kind: scheme[1] as Mode } : { kind: 'scoped' };
  }
  const all = splitTop(text, ',').map((s) => selectorWhere(s.trim()));
  // `:root, .light` applies everywhere; `.dark, .card` still sets the dark theme.
  for (const kind of ['root', 'light', 'dark', 'named'] as const) {
    const hit = all.find((w) => w.kind === kind);
    if (hit) return hit;
  }
  return { kind: 'scoped' };
}

/** The place of a nested block, given the place of the block around it. */
function nest(outer: Where, inner: Where): Where {
  if (outer.kind === 'through') return inner;
  if (inner.kind === 'through' || inner.kind === outer.kind) return outer.kind === 'named' ? { kind: 'scoped' } : outer;
  if (outer.kind === 'scoped' || inner.kind === 'scoped') return { kind: 'scoped' };
  if (outer.kind === 'root') return inner;
  if (inner.kind === 'root') return outer;
  return { kind: 'scoped' };
}

/** Split on a separator that is not inside brackets or quotes. */
export function splitTop(text: string, separator: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === separator && depth <= 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** Add what one stylesheet declares to `theme`. `lineComments`: the file is SCSS or Less. */
export function readTheme(css: string, theme: ThemeVars = emptyTheme(), lineComments = false): ThemeVars {
  interface Block {
    where: Where;
    vars: [string, string][];
    dark: boolean;
  }
  const stack: Block[] = [{ where: { kind: 'through' }, vars: [], dark: false }];
  let text = ''; // the statement being read, without comments
  let parens = 0;

  const statement = (): void => {
    const block = stack.at(-1)!;
    const s = text.trim();
    text = '';
    const variable = /^(--[\w-]+)\s*:(.*)$/s.exec(s);
    if (variable) block.vars.push([variable[1]!, variable[2]!.replace(/!important\s*$/, '').trim()]);
    else if (/^color-scheme\s*:\s*dark\s*$/.test(s)) block.dark = true;
    else if (s.startsWith('@import')) {
      const file = /^@import\s+(?:url\(\s*)?["']?(\.{1,2}\/[^"')\s]+)/.exec(s)?.[1];
      if (file) theme.imports.push(file);
    }
  };
  const close = (block: Block): void => {
    const { where } = block;
    let into: Vars | undefined;
    if (where.kind === 'root' || where.kind === 'light' || where.kind === 'dark') into = theme[where.kind];
    else if (where.kind === 'named') {
      const known = theme.named.get(where.name) ?? { vars: new Map(), dark: false };
      if (block.vars.length) theme.named.set(where.name, known);
      known.dark ||= block.dark;
      into = known.vars;
    }
    for (const [name, value] of block.vars) {
      if (into) into.set(name, value);
      else theme.scoped.add(name);
    }
  };

  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1;
      text += ' ';
    } else if (lineComments && c === '/' && css[i + 1] === '/' && css[i - 1] !== ':') {
      const end = css.indexOf('\n', i);
      if (end < 0) break;
      i = end - 1;
    } else if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < css.length && css[end] !== c && css[end] !== '\n') end += css[end] === '\\' ? 2 : 1;
      text += css.slice(i, end + 1);
      i = end;
    } else if (c === '(') {
      parens++;
      text += c;
    } else if (c === ')') {
      parens = Math.max(0, parens - 1);
      text += c;
    } else if (c === '{') {
      stack.push({ where: nest(stack.at(-1)!.where, preludeWhere(text)), vars: [], dark: false });
      text = '';
      parens = 0;
    } else if (c === '}') {
      statement();
      if (stack.length > 1) close(stack.pop()!);
      parens = 0;
    } else if (c === ';' && parens === 0) statement();
    else text += c;
  }
  return theme;
}

/** Thrown while a value is worked out; the message completes "--x: …" in the report. */
export class Unreadable extends Error {}

/** Longest text a chain of `var()` may grow to. Real values are far shorter; nested references can double each time. */
const MAX_VALUE = 4000;
const MAX_CHAIN = 50;

/** The variables as one theme sees them. */
export class ThemeView {
  private readonly cache = new Map<string, string | Unreadable>();

  constructor(
    private readonly layers: Vars[],
    readonly mode: Mode,
  ) {}

  names(): string[] {
    return [...new Set(this.layers.flatMap((l) => [...l.keys()]))];
  }

  raw(name: string): string | undefined {
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const value = this.layers[i]!.get(name);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  /** The value with every `var()` filled in. */
  value(name: string, seen: string[] = []): string {
    const known = this.cache.get(name);
    if (known instanceof Unreadable) throw known;
    if (known !== undefined) return known;
    try {
      if (seen.includes(name)) throw new Unreadable('refers to itself');
      if (seen.length > MAX_CHAIN) throw new Unreadable('goes through too many other variables');
      const value = this.fill(this.raw(name)!, [...seen, name]);
      if (value.length > MAX_VALUE) throw new Unreadable('is too long to work out');
      this.cache.set(name, value);
      return value;
    } catch (err) {
      if (err instanceof Unreadable) this.cache.set(name, err);
      throw err;
    }
  }

  private fill(text: string, seen: string[]): string {
    if (text.length > MAX_VALUE) throw new Unreadable('is too long to work out');
    let out = '';
    let done = 0;
    for (const m of text.matchAll(/\b(var|light-dark)\(/g)) {
      if (m.index < done) continue; // inside one that was just filled in
      const start = m.index + m[0].length;
      let end = start;
      for (let depth = 1; end < text.length; end++) {
        if (text[end] === '(') depth++;
        else if (text[end] === ')' && --depth === 0) break;
      }
      const args = splitTop(text.slice(start, end), ',');
      out += text.slice(done, m.index) + (m[1] === 'var' ? this.reference(args, seen) : this.fill((args[this.mode === 'dark' ? 1 : 0] ?? '').trim(), seen));
      done = end + 1;
      if (out.length > MAX_VALUE) throw new Unreadable('is too long to work out');
    }
    return out + text.slice(done);
  }

  private reference([name = '', ...fallback]: string[], seen: string[]): string {
    const variable = name.trim();
    if (this.raw(variable) !== undefined) return this.value(variable, seen);
    if (fallback.length) return this.fill(fallback.join(',').trim(), seen);
    throw new Unreadable(`uses ${variable}, which these files do not set`);
  }
}

/** A CSS color, or the bare channels of one (`240 10% 4%`, `79 70 229`) as older shadcn and Tailwind setups store them. */
export function readColor(value: string): ColorValue | undefined {
  const text = value.trim();
  const bare = /^([\d.]+)(?:deg)?[\s,]+([\d.]+)(%?)[\s,]+([\d.]+)(%?)$/.exec(text);
  if (bare) {
    const [, a, b, p1, c, p2] = bare;
    if (p1 && p2) return readCssColor(`hsl(${a} ${b}% ${c}%)`);
    if (!p1 && !p2 && [a, b, c].every((n) => Number(n) <= 255)) return readCssColor(`rgb(${a} ${b} ${c})`);
    return undefined;
  }
  // Sass and Tokens Studio put a whole color in front of the opacity.
  const faded = /^rgba?\(\s*(#[\da-f]{3,8})\s*,\s*([\d.]+)(%?)\s*\)$/i.exec(text);
  if (faded) {
    const color = readCssColor(faded[1]!);
    return color && { ...color, alpha: Math.min(1, Number(faded[2]) / (faded[3] ? 100 : 1)) };
  }
  // culori also takes hex digits without the `#`, which would turn `400` and `add` into colors.
  return /^[0-9a-f]+$/i.test(text) ? undefined : readCssColor(text);
}

export interface Quantity {
  value: number;
  /** Empty for a plain number. */
  unit: '' | 'px' | 'rem' | 'em' | 'ms';
}

/** A number, length or duration, working out `calc()` when its units can be combined. */
export function readQuantity(value: string): Quantity | undefined {
  const tokens = value.match(/calc\(|[()*/+]|-?\d*\.?\d+(?:[a-z%]+)?|-|\S/gi) ?? [];
  let at = 0;
  const fail = Symbol('unreadable');

  const primary = (): Quantity => {
    const t = tokens[at++];
    if (t === undefined) throw fail;
    if (t === '(' || /^calc\($/i.test(t)) {
      const inner = sum();
      if (tokens[at++] !== ')') throw fail;
      return inner;
    }
    const m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(t);
    if (!m) throw fail;
    const n = Number(m[1]);
    const unit = m[2]!.toLowerCase();
    if (unit === 's') return { value: n * 1000, unit: 'ms' };
    if (unit === '' || unit === 'px' || unit === 'rem' || unit === 'em' || unit === 'ms') return { value: n, unit };
    throw fail;
  };
  const product = (): Quantity => {
    let left = primary();
    while (tokens[at] === '*' || tokens[at] === '/') {
      const op = tokens[at++];
      const right = primary();
      if (op === '*') {
        if (left.unit && right.unit) throw fail;
        left = { value: left.value * right.value, unit: left.unit || right.unit };
      } else {
        if (right.value === 0 || (right.unit && right.unit !== left.unit)) throw fail;
        left = { value: left.value / right.value, unit: right.unit ? '' : left.unit };
      }
    }
    return left;
  };
  const sum = (): Quantity => {
    let left = product();
    while (tokens[at] !== undefined && tokens[at] !== ')') {
      const t = tokens[at]!;
      let sign = 1;
      if (t === '+' || t === '-') {
        at++;
        sign = t === '-' ? -1 : 1;
      } else if (!/^-\d/.test(t)) throw fail; // `8px -2px` is only a sum when the sign was read as part of the number
      let right = product();
      if (left.unit !== right.unit) {
        const px = (q: Quantity): number | undefined => (q.unit === 'px' || q.value === 0 ? q.value : q.unit === 'rem' ? q.value * 16 : undefined);
        const [a, b] = [px(left), px(right)];
        if (a === undefined || b === undefined) throw fail;
        left = { value: a / 16, unit: 'rem' };
        right = { value: b / 16, unit: 'rem' };
      }
      left = { value: left.value + sign * right.value, unit: left.unit };
    }
    return left;
  };

  try {
    const result = /calc\(/i.test(value) ? sum() : primary();
    if (at !== tokens.length || !Number.isFinite(result.value)) return undefined;
    return { value: Number(result.value.toFixed(4)), unit: result.unit };
  } catch (err) {
    if (err === fail) return undefined;
    throw err;
  }
}
