import { cssValue, type ColorValue, type Token } from '../tokens.js';
import type { Mode, ThemeVars } from './css.js';
import { fontFamily, wordsOf } from './names.js';

/**
 * Reads design token files as if they were a stylesheet: every token becomes a variable and every alias a `var()`.
 * Takes the DTCG format and its resolver files, and the older `value`/`type` files of Style Dictionary and Tokens Studio.
 */

type Json = null | boolean | number | string | Json[] | JsonObject;
interface JsonObject {
  [key: string]: Json;
}
interface Source {
  file: string;
  text: string;
}
interface Doc {
  file: string;
  json: JsonObject;
}
/** One tree of tokens, and the theme it belongs to if it is only for one. */
interface Layer {
  doc: Doc;
  tree: JsonObject;
  mode?: Mode;
}

export const TOKEN_FILE = /\.(?:json|tokens)$/i;

export const SKIPPED = {
  text: 'Kaava has fonts and type sizes, not text styles',
  shadow: "shadows come from Kaava's style",
  composite: 'Kaava has no token of this kind',
  modified: 'Tokens Studio adjusts this color with a modifier, which Kaava does not work out',
} as const;
type Skip = keyof typeof SKIPPED;

interface Entry {
  /** As written in the file, with the names of groups. */
  path: string;
  /** The same token in another theme has the same id. */
  id: string;
  mode: Mode | undefined;
  /** The theme named in the path itself, such as `dark` in `color.dark.bg`. */
  own: Mode | undefined;
  value: Json;
  type: string;
  layer: Layer;
  skip?: Skip;
}

const MAX_TOKENS = 20_000;
const MAX_DEPTH = 40;
const MAX_TEXT = 4000;

const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: JsonObject, key: string): Json | undefined => (Object.hasOwn(o, key) ? o[key] : undefined);
/** `dark`, `Dark mode`, `theme-dark`, `Tokens/Dark`. */
const themeOf = (name: string): Mode | undefined =>
  /^(?:(?:theme|mode|scheme)[-_ ]?)?(light|dark)(?:[-_ ]?(?:theme|mode|scheme))?$/i.exec(name.split('/').at(-1)!.trim())?.[1]?.toLowerCase() as Mode | undefined;

function parse({ file, text }: Source): Doc {
  let json: Json;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, '')) as Json;
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
  }
  return { file: file.replaceAll('\\', '/'), json: isObject(json) ? json : {} };
}

const isResolver = (json: JsonObject): boolean => Array.isArray(own(json, 'resolutionOrder'));

// References

/** `#/color/blue/$value` -> its steps. */
const pointerSteps = (pointer: string): string[] =>
  pointer
    .replace(/^#?\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));

function follow(from: Json, steps: string[]): Json | undefined {
  let at: Json | undefined = from;
  for (const step of steps) at = Array.isArray(at) ? at[Number(step)] : isObject(at) ? own(at, step) : undefined;
  return at;
}

/** A path as the file `from` writes it, relative to where `from` itself is. */
function beside(from: string, target: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** The files a resolver file is made of, relative to the same root as the file itself. */
export function resolverFiles(source: Source): string[] {
  const doc = parse(source);
  if (!isResolver(doc.json)) return [];
  const found = new Set<string>();
  const visit = (node: Json, depth: number): void => {
    if (depth > MAX_DEPTH || typeof node !== 'object' || node === null) return;
    const ref = isObject(node) ? own(node, '$ref') : undefined;
    if (typeof ref === 'string' && !ref.startsWith('#') && !/^[a-z]+:/i.test(ref)) found.add(beside(doc.file, ref.split('#')[0]!));
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  for (const key of ['sets', 'modifiers', 'resolutionOrder']) visit(own(doc.json, key) ?? null, 0);
  return [...found];
}

/** The trees a resolver file puts together: once for light and once for dark, or once when it has no such themes. */
function resolve(resolver: Doc, docs: Doc[], notes: string[]): Layer[] {
  const problem = (text: string): Error => new Error(`${resolver.file}: ${text}`);
  let visits = 0;
  const trees = (sources: Json | undefined, depth = 0): { doc: Doc; tree: JsonObject }[] => {
    if (depth > MAX_DEPTH || ++visits > 5000) throw problem('its references go in a circle, or there are too many.');
    return (Array.isArray(sources) ? sources : []).flatMap((source) => {
      if (!isObject(source)) return [];
      const ref = own(source, '$ref');
      if (typeof ref !== 'string') return [{ doc: resolver, tree: source }];
      const [name = '', pointer = ''] = ref.split('#');
      const doc = name ? docs.find((d) => d.file === beside(resolver.file, name)) : resolver;
      if (!doc) throw problem(`it takes tokens from ${name}, which was not read.`);
      const target = pointer ? follow(doc.json, pointerSteps(pointer)) : doc.json;
      if (!isObject(target)) throw problem(`"${ref}" points at nothing.`);
      return Array.isArray(own(target, 'sources')) ? trees(own(target, 'sources'), depth + 1) : [{ doc, tree: target }];
    });
  };

  interface Step {
    name: string;
    contexts?: JsonObject;
    fallback?: string;
    sources?: Json;
  }
  const steps = (own(resolver.json, 'resolutionOrder') as Json[]).map((item): Step => {
    const ref = isObject(item) ? own(item, '$ref') : undefined;
    const target = typeof ref === 'string' ? follow(resolver.json, pointerSteps(ref)) : item;
    if (!isObject(target)) throw problem(`its resolutionOrder has ${JSON.stringify(item)?.slice(0, 80)}, which points at nothing.`);
    const name = typeof ref === 'string' ? pointerSteps(ref).at(-1)! : String(own(target, 'name') ?? '');
    const contexts = own(target, 'contexts');
    const fallback = own(target, 'default');
    return isObject(contexts) ? { name, contexts, ...(typeof fallback === 'string' ? { fallback } : {}) } : { name, sources: own(target, 'sources') ?? [] };
  });

  /** The context for a theme. Next to a dark one, the light one may just be called `default`. */
  const contextFor = (s: Step, mode: Mode): string | undefined => {
    const all = Object.keys(s.contexts ?? {});
    const named = all.find((c) => themeOf(c) === mode);
    if (named || mode === 'dark') return named;
    const others = all.filter((c) => !themeOf(c));
    return s.fallback && others.includes(s.fallback) ? s.fallback : others[0];
  };
  const themed = (s: Step): boolean => !!contextFor(s, 'dark') && !!contextFor(s, 'light');
  for (const s of steps) {
    if (!s.contexts || themed(s)) continue;
    const all = Object.keys(s.contexts);
    if (all.length > 1) notes.push(`"${s.name}" can be ${all.join(', ')}; this is ${s.fallback ?? all[0]}.`);
  }
  const modes: (Mode | undefined)[] = steps.some(themed) ? ['light', 'dark'] : [undefined];
  return modes.flatMap((mode) =>
    steps.flatMap((s) => {
      const all = Object.keys(s.contexts ?? {});
      const context = themed(s) ? contextFor(s, mode!) : (s.fallback ?? all[0]);
      return trees(s.contexts ? context !== undefined && own(s.contexts, context) : s.sources).map((t) => ({ ...t, ...(mode ? { mode } : {}) }));
    }),
  );
}

/** `tokens.dark.json` and `themes/dark/color.json` hold a dark theme. */
function fileTheme(file: string): Mode | undefined {
  for (const part of file.split('/').reverse()) {
    const words = part.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z]+/);
    const [light, dark] = [words.includes('light'), words.includes('dark')];
    if (light !== dark) return light ? 'light' : 'dark';
  }
  return undefined;
}

// Tokens

/** Words for the tier a token is in, not for what it is. */
const TIER = /^(?:primitives?|semantics?|alias(?:es)?|globals?|core|ui)$/i;
const WRAPPER = /^(?:foundations?|ref|reference|sys|system|tokens?|themes?|design-?tokens|values?|typography|dimensions?|common|options|decisions)$/i;
const PLURAL = /\b(color|colour|size|weight|height|famil|spacing|shadow|border|font|background|surface|corner|duration)(?:ies|s)\b/g;

function variableName(parts: string[]): string {
  let left = parts.filter((p, i) => i === parts.length - 1 || !TIER.test(p));
  while (left.length > 1 && WRAPPER.test(left[0]!)) {
    const colors = /^typography$/i.test(left[0]!) && left.some((p) => /^colou?rs?\b/i.test(p));
    left = colors ? ['text', ...left.slice(1)] : left.slice(1);
  }
  const words = left
    .map((p) => p.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase())
    .filter((p, i, all) => p !== all[i - 1])
    .join('-')
    .replace(/[^\w-]+/g, '-')
    .replace(/\bradii\b/g, 'radius')
    .replace(PLURAL, (_, word: string) => (word === 'famil' ? 'family' : word));
  return `--${words.replace(/^[-_]+|[-_]+$/g, '') || 'token'}`;
}

class Reader {
  readonly entries: Entry[] = [];
  private readonly byPath = new Map<string, Entry[]>();
  private readonly byTail = new Map<string, Entry[]>();
  private readonly names = new Map<string, string>();
  private readonly used = new Map<string, number>();
  private readonly missing = new Map<string, string>();
  private groups = 0;
  private readonly literals = new Map<Entry, string | undefined>();
  /** Variable -> the token as its file has it. */
  readonly labels = new Map<string, string>();

  constructor(private readonly layers: Layer[]) {
    for (const layer of layers) this.layer(layer);
    for (const e of this.entries) {
      const parts = e.path.split('.');
      this.byPath.set(e.path, [...(this.byPath.get(e.path) ?? []), e]);
      for (let i = 1; i < Math.min(parts.length, 6); i++) {
        const tail = parts.slice(i).join('.');
        const known = this.byTail.get(tail);
        if (known) known.push(e);
        else this.byTail.set(tail, [e]);
      }
      if (this.names.has(e.id)) continue;
      this.names.set(e.id, this.name(e.id));
    }
  }

  /** A variable for a token path. Two may only differ in words that are left out; dashes keep those apart and say nothing. */
  private name(path: string): string {
    const plain = variableName(path.split('.'));
    const n = this.used.get(plain) ?? 0;
    this.used.set(plain, n + 1);
    const name = n ? `${plain}_${n.toString(2).replaceAll('0', '-').replaceAll('1', '_')}` : plain;
    this.labels.set(name, path);
    return name;
  }

  private layer(layer: Layer): void {
    const { tree } = layer;
    const legacy = !hasKey(tree, '$value');
    const order = follow(tree, ['$metadata', 'tokenSetOrder']);
    if (!Array.isArray(order)) return this.group(layer, tree, [], [], undefined, '', legacy, []);
    // Tokens Studio: the top level holds sets, which go on top of each other and are not part of a token's name.
    const sets = [...new Set([...order.filter((s): s is string => typeof s === 'string'), ...Object.keys(tree)])];
    for (const set of sets) {
      const group = own(tree, set);
      if (!set.startsWith('$') && isObject(group)) this.group(layer, group, [set], [], themeOf(set), '', legacy, []);
    }
  }

  private group(layer: Layer, node: JsonObject, path: string[], id: string[], theme: Mode | undefined, inherited: string, legacy: boolean, extended: string[]): void {
    if (path.length > MAX_DEPTH) throw new Error(`${layer.doc.file} nests its groups more than ${MAX_DEPTH} deep.`);
    if (++this.groups > MAX_TOKENS) throw new Error(`${layer.doc.file} brings the number of groups above ${MAX_TOKENS}.`);
    const typeOf = (n: JsonObject): string => {
      const t = own(n, '$type') ?? (legacy ? own(n, 'type') : undefined);
      return typeof t === 'string' ? t : inherited;
    };
    const type = typeOf(node);

    const base = own(node, '$extends') ?? own(node, '$ref');
    if (typeof base === 'string') {
      const from = base.startsWith('{') ? base.slice(1, -1) : pointerSteps(base).join('.');
      if (extended.includes(from)) throw new Error(`${layer.doc.file}: the group "${from}" extends itself.`);
      const target = this.groupAt(from, layer);
      if (target) this.group(layer, target, path, id, theme, type, legacy, [...extended, from]);
    }

    const keys = Object.keys(node).filter((k) => !k.startsWith('$') || k === '$root');
    const isToken = (n: Json | undefined): n is JsonObject => {
      if (!isObject(n)) return false;
      if (Object.hasOwn(n, '$value')) return true;
      if (legacy) return Object.hasOwn(n, 'value') && (!isObject(n.value) || Object.hasOwn(n, 'type'));
      const ref = own(n, '$ref');
      return typeof ref === 'string' && !this.groupAt(pointerSteps(ref).join('.'), layer);
    };
    const themes = keys.map(themeOf);
    const both = themes.includes('light') && themes.includes('dark');

    keys.forEach((key, i) => {
      const child = own(node, key);
      if (!isObject(child)) return;
      const token = isToken(child);
      // A group called `dark` is a theme at the top, or next to a `light` one. `primary.light`, `.main` and `.dark` are shades.
      const named = themes[i] && (token ? both && keys.length === 2 : both || id.every((p) => TIER.test(p) || WRAPPER.test(p))) ? themes[i] : undefined;
      // A dark file with a `light` group in it: that is only a name.
      const mode = layer.mode && named !== layer.mode ? undefined : named;
      const nextPath = [...path, key];
      const nextId = mode || key === '$root' ? id : [...id, key];
      if (token) this.token(layer, child, nextPath, nextId, mode ?? theme, typeOf(child) || type, legacy);
      else this.group(layer, child, nextPath, nextId, mode ?? theme, type, legacy, extended);
    });
  }

  private groupAt(path: string, layer: Layer): JsonObject | undefined {
    const isGroup = (n: Json | undefined): n is JsonObject => isObject(n) && !Object.hasOwn(n, '$value');
    const here = follow(layer.tree, path.split('.'));
    if (isGroup(here)) return here;
    for (const other of this.layers) {
      if (other.mode && other.mode !== layer.mode) continue;
      const there = follow(other.tree, path.split('.'));
      if (isGroup(there)) return there;
    }
    return undefined;
  }

  private token(layer: Layer, node: JsonObject, path: string[], id: string[], theme: Mode | undefined, type: string, legacy: boolean): void {
    if (this.entries.length >= MAX_TOKENS) throw new Error(`${layer.doc.file} brings the number of tokens above ${MAX_TOKENS}. Import the files with the colors, fonts and corners only.`);
    const ref = own(node, '$ref');
    const value = own(node, '$value') ?? (legacy ? own(node, 'value') : undefined) ?? (typeof ref === 'string' ? { $ref: ref } : null);
    const extensions = own(node, '$extensions') ?? null;
    const entry: Entry = { path: path.filter((p) => p !== '$root').join('.'), id: id.join('.') || path.join('.'), mode: layer.mode ?? theme, own: theme, value, type, layer };
    if (follow(extensions, ['studio.tokens', 'modify'])) entry.skip = 'modified';

    // A value per theme, in the token itself or in an extension such as `{ "mode": { "light": …, "dark": … } }`.
    const inExtensions = isObject(extensions) ? [extensions, ...Object.values(extensions)].flatMap((e) => (isObject(e) ? [own(e, 'mode'), own(e, 'modes')] : [])) : [];
    const perTheme = [value, ...inExtensions].find((v): v is JsonObject => isObject(v) && Object.keys(v).some((k) => themeOf(k)));
    if (perTheme !== value) this.entries.push(entry);
    if (!perTheme || entry.mode) return;
    for (const [name, v] of Object.entries(perTheme)) {
      const mode = themeOf(name);
      if (mode) this.entries.push({ ...entry, mode, value: isObject(v) && Object.hasOwn(v, '$value') ? v.$value! : v });
    }
  }

  // Values

  /** The token an alias means. Files from Tokens Studio leave the first groups out of the path. */
  private target(path: string, from: Entry): Entry | undefined {
    const plain = path.trim().replace(/\.\$root$/, '');
    const shorter = plain.replace(/\.value$/, '');
    for (const found of [this.byPath.get(plain), this.byPath.get(shorter), this.byTail.get(plain), this.byTail.get(shorter)]) {
      if (found) return found.findLast((e) => e.mode === from.mode) ?? found.findLast((e) => !e.mode) ?? found.at(-1);
    }
    return undefined;
  }

  /** The value as CSS text, or why there is none. */
  css(entry: Entry): { text: string } | { skip: Skip } {
    const seen = new Set<Entry>();
    for (let e: Entry | undefined = entry; e && !seen.has(e) && seen.size < MAX_DEPTH; ) {
      seen.add(e);
      const skip: Skip | undefined = e.skip ?? this.composite(e);
      if (skip) return { skip };
      const next: string | undefined = this.aliasOf(e.value, e);
      e = next === undefined ? undefined : this.target(next, e);
    }
    return { text: this.text(entry, (path) => this.reference(path, entry)) ?? '' };
  }

  private reference(path: string, from: Entry): string {
    const target = this.target(path, from);
    if (!target) {
      if (!this.missing.has(path)) this.missing.set(path, this.name(path));
      return `var(${this.missing.get(path)!})`;
    }
    // A light theme that picks a color out of the `dark` scale means that one, whatever the theme.
    if (target.own && target.own !== from.mode) return this.literal(target) ?? '';
    return `var(${this.names.get(target.id)!})`;
  }

  private literal(entry: Entry): string | undefined {
    if (this.literals.has(entry)) return this.literals.get(entry);
    this.literals.set(entry, undefined); // Stands while it is worked out, so a circle comes to nothing.
    const text = this.text(entry, (path) => {
      const target = this.target(path, entry);
      return (target && this.literal(target)) ?? '';
    });
    const kept = text && text.length <= MAX_TEXT ? text : undefined;
    this.literals.set(entry, kept);
    return kept;
  }

  private aliasOf(value: Json, entry: Entry): string | undefined {
    if (typeof value === 'string') return /^\{([^{}]+)\}$/.exec(value.trim())?.[1];
    const ref = isObject(value) ? own(value, '$ref') : undefined;
    if (typeof ref !== 'string') return undefined;
    const steps = pointerSteps(ref);
    if (steps.at(-1) === '$value') return steps.slice(0, -1).join('.');
    const at = follow(entry.layer.tree, steps);
    return isObject(at) && Object.hasOwn(at, '$value') ? steps.join('.') : undefined;
  }

  private composite({ value, type }: Entry): Skip | undefined {
    if (/shadow|elevation/i.test(type)) return 'shadow';
    if (type === 'typography') return 'text';
    if (/^(?:border|gradient|transition|strokeStyle|composition|asset|boolean|cubicBezier)$/.test(type)) return 'composite';
    if (Array.isArray(value)) return value.some((v) => typeof v === 'object') ? 'composite' : undefined;
    if (!isObject(value) || own(value, '$ref')) return undefined;
    const has = (...keys: string[]): boolean => keys.some((k) => Object.hasOwn(value, k));
    if (has('fontSize', 'fontFamily')) return 'text';
    return has('value', 'colorSpace') ? undefined : has('blur') ? 'shadow' : 'composite';
  }

  private text(entry: Entry, reference: (path: string) => string): string | undefined {
    const alias = this.aliasOf(entry.value, entry);
    if (alias !== undefined) return reference(alias);
    const value = this.filled(entry.value, entry, { left: 200 });
    if (typeof value === 'string') {
      if (value.length > MAX_TEXT) return undefined;
      const text = value.replace(/\{([^{}]+)\}/g, (_, path: string) => reference(path));
      // Tokens Studio does arithmetic: `{space.base} * 2`.
      return text !== value && !/^[a-z-]+\(/i.test(value) && /[*/+]|\s-\s/.test(text) ? `calc(${text})` : plain(text, entry.type);
    }
    if (typeof value === 'number') return plain(String(value), entry.type);
    if (Array.isArray(value)) return value.every((v) => typeof v === 'string') ? family(value as string[]) : undefined;
    if (!isObject(value)) return undefined;
    if (Object.hasOwn(value, 'colorSpace')) return colorText(value);
    const [amount, unit] = [own(value, 'value'), own(value, 'unit')];
    if (typeof amount !== 'number' && typeof amount !== 'string') return undefined;
    return `${amount}${typeof unit === 'string' ? unit : ''}`;
  }

  /** References to a part of another value, such as `#/base/blue/$value/components/0`. */
  private filled(value: Json, entry: Entry, budget: { left: number }): Json {
    if (typeof value !== 'object' || value === null) return value;
    if (--budget.left < 0) return null;
    if (Array.isArray(value)) return value.map((v) => this.filled(v, entry, budget));
    const ref = own(value, '$ref');
    if (typeof ref === 'string') return this.filled(follow(entry.layer.tree, pointerSteps(ref)) ?? null, entry, budget);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.filled(v, entry, budget)]));
  }

  // The result

  write(theme: ThemeVars, skipped: Map<string, string>): void {
    for (const entry of this.entries) {
      const name = this.names.get(entry.id)!;
      const css = this.css(entry);
      if ('skip' in css) skipped.set(name, SKIPPED[css.skip]);
      else theme[entry.mode ?? 'root'].set(name, css.text);
    }
    const all = [theme.root, theme.light, theme.dark];
    for (const name of [...skipped.keys()]) if (all.some((vars) => vars.has(name))) skipped.delete(name);
    if (![...theme.root.keys(), ...theme.light.keys()].some((n) => fontFamily(wordsOf(n)))) this.fontsOfTextStyles(theme);
  }

  /** Design tools often say which fonts there are only in their text styles. */
  private fontsOfTextStyles(theme: ThemeVars): void {
    const count = { sans: new Map<string, string[]>(), display: new Map<string, string[]>(), mono: new Map<string, string[]>() };
    for (const entry of this.entries) {
      if (entry.mode === 'dark' || !isObject(entry.value)) continue;
      const font = own(entry.value, 'fontFamily');
      if (font === undefined) continue;
      const text = this.text({ ...entry, value: font, type: 'fontFamily' }, (path) => this.reference(path, entry));
      if (!text) continue;
      const kind = /mono|code/i.test(entry.path) ? 'mono' : /head|display|title|\bh[1-6]\b/i.test(entry.path) ? 'display' : 'sans';
      count[kind].set(text, [...(count[kind].get(text) ?? []), entry.path]);
    }
    if (!count.sans.size) count.sans = count.display;
    for (const kind of ['sans', 'display', 'mono'] as const) {
      const [most] = [...count[kind]].sort((a, b) => b[1].length - a[1].length);
      if (!most) continue;
      const name = `--font-family-${kind}`;
      theme.root.set(name, most[0]);
      this.labels.set(name, `${most[1][0]} (font)`);
    }
  }
}

function hasKey(node: Json, key: string, depth = 0): boolean {
  if (typeof node !== 'object' || node === null || depth > MAX_DEPTH) return false;
  return Object.hasOwn(node, key) || Object.values(node).some((v) => hasKey(v, key, depth + 1));
}

const family = (names: string[]): string => cssValue({ $type: 'fontFamily', $value: names } as Token, (path) => path);

const WEIGHTS: Record<string, number> = { thin: 100, extralight: 200, light: 300, regular: 400, normal: 400, book: 400, medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, black: 900, heavy: 900 };

/** Numbers and words whose unit is in the type. */
function plain(text: string, type: string): string {
  const kind = type.toLowerCase();
  if (/^fontweights?$/.test(kind)) return String(WEIGHTS[text.toLowerCase().replace(/[\s-]+|italic/g, '')] ?? text);
  if (/^fontfamil(?:y|ies)$/.test(kind)) return text.includes(',') || text.startsWith('var(') ? text : family([text]);
  const amount = /^(-?[\d.]+)(%?)$/.exec(text.trim());
  if (!amount) return text;
  const n = Number(amount[1]);
  if (amount[2]) return /^lineheights?$/.test(kind) ? String(n / 100) : /^letterspacing$/.test(kind) ? `${n / 100}em` : text;
  // A line height of 1.5 is a factor and one of 24 a length.
  if (/^lineheights?$/.test(kind)) return n > 4 ? `${n}px` : text;
  return /^(?:dimension|spacing|sizing|size|borderradius|borderwidth|fontsizes?|letterspacing)$/.test(kind) ? `${n}px` : text;
}

function colorText(value: JsonObject): string | undefined {
  const components = own(value, 'components') ?? own(value, 'channels');
  const space = String(value.colorSpace);
  const alpha = own(value, 'alpha');
  const hasAlpha = typeof alpha === 'number' && alpha < 1;
  // The author's own sRGB version, if there is one, is what the color was meant to look like.
  if (typeof value.hex === 'string' && /^#[\da-f]{6}$/i.test(value.hex)) {
    return hasAlpha ? cssValue({ $type: 'color', $value: { hex: value.hex, alpha } as ColorValue }, (path) => path) : value.hex;
  }
  if (!Array.isArray(components) || components.length !== 3 || !components.every((c) => typeof c === 'number' || c === 'none')) return undefined;
  const [a, b, c] = components as (number | 'none')[];
  const end = hasAlpha ? ` / ${alpha})` : ')';
  const percent = (n: number | 'none' | undefined): string => (n === 'none' ? 'none' : `${n}%`);
  if (space === 'hsl' || space === 'hwb') return `${space}(${a} ${percent(b)} ${percent(c)}${end}`;
  if (/^(?:ok)?l(?:ab|ch)$/.test(space)) return `${space}(${a} ${b} ${c}${end}`;
  return /^[a-z\d-]+$/.test(space) ? `color(${space} ${a} ${b} ${c}${end}` : undefined;
}

export interface TokenNames {
  /** Variable -> path of the token it stands for. */
  labels: Map<string, string>;
  /** Tokens without a CSS value, and why. */
  skipped: Map<string, string>;
  notes: string[];
}

/** Add the tokens of all files to `theme`, as variables. */
export function readTokens(sources: Source[], theme: ThemeVars): TokenNames {
  const docs = sources.map(parse);
  const resolvers = docs.filter((d) => isResolver(d.json));
  if (resolvers.length > 1) throw new Error(`${resolvers.map((r) => r.file).join(' and ')} each put a whole system together. Import one of them.`);
  const notes: string[] = [];
  const layers = resolvers[0]
    ? resolve(resolvers[0], docs, notes)
    : docs.map((doc): Layer => {
        const mode = fileTheme(doc.file);
        return { doc, tree: doc.json, ...(mode ? { mode } : {}) };
      });
  const reader = new Reader(layers);
  const skipped = new Map<string, string>();
  reader.write(theme, skipped);
  return { labels: reader.labels, skipped, notes };
}
