import { describe, expect, it } from 'vitest';
import { renderTargets } from '../src/emit/index.js';
import { buildSystem, layersOf } from '../src/engine/resolve.js';
import { importTheme, type ImportOptions, type ImportResult } from '../src/import/index.js';
import { resolverFiles } from '../src/import/tokens.js';
import type { Brief } from '../src/schema.js';
import { resolveToken, type ColorValue } from '../src/tokens.js';

type Files = Record<string, unknown>;
const tokens = (files: Files, options?: ImportOptions): ImportResult =>
  importTheme(Object.entries(files).map(([file, json]) => ({ file, text: typeof json === 'string' ? json : JSON.stringify(json) })), options);
/** Token -> where it went, and its values. */
const placed = (r: ImportResult): Record<string, string> =>
  Object.fromEntries(r.placed.map((p) => [p.variable, `${p.token} ${p.light ?? '-'}${p.dark === undefined ? '' : ` | ${p.dark}`}`]));
const reasons = (r: ImportResult): Record<string, string> => Object.fromEntries(r.unplaced.flatMap((u) => u.variables.map((v) => [v, u.reason])));
const color = ($value: unknown) => ({ $type: 'color', $value });
const srgb = (...components: number[]) => ({ colorSpace: 'srgb', components });

describe('importing DTCG token files', () => {
  it('follows aliases, inherited types and the units a type implies', () => {
    const r = tokens({
      'design.tokens.json': {
        color: {
          $type: 'color',
          blue: { 500: { $value: '#1d4ed8' }, 600: { $value: '#1e40af' } },
          action: { $description: 'x', brand: { $value: '{color.blue.500}' } },
          brand: { default: { $value: '{color.blue.500}' }, hover: { $value: '{color.blue.600}' }, container: { $value: '#dbeafe' } },
          bg: { app: { $value: '#fafafa' } },
          text: { primary: { $value: '#000a1a' }, 'on-brand': { $value: '#ffffff' } },
        },
        radius: { $type: 'dimension', md: { $value: { value: 10, unit: 'px' } }, lg: { $value: 14 } },
        font: {
          family: { sans: { $type: 'fontFamily', $value: ['Open Sans', 'sans-serif'] } },
          weight: { bold: { $type: 'fontWeight', $value: 'Extra Bold' } },
          lineHeight: { base: { $type: 'lineHeight', $value: '150%' } },
        },
        shadow: { sm: { $type: 'shadow', $value: { offsetX: { value: 0, unit: 'px' } } } },
      },
    });
    expect(r.format).toBe('tokens');
    expect(placed(r)).toMatchObject({
      'color.brand.default': 'color.primary #1d4ed8',
      'color.brand.hover': 'color.primary-hover #1e40af',
      'color.brand.container': 'color.primary-subtle #dbeafe',
      'color.bg.app': 'color.bg #fafafa',
      'color.text.primary': 'color.fg #000a1a',
      'color.text.on-brand': 'color.on-primary #ffffff',
      'color.blue.500': 'palette.primary.500 #1d4ed8',
      'radius.md': 'radius.md 10px',
      'radius.lg': 'radius.lg 14px',
      'font.family.sans': 'font.family.sans "Open Sans", sans-serif',
      'font.weight.bold': 'font.weight.bold 800',
      'font.lineHeight.base': 'font.lineHeight.base 1.5',
    });
    expect(reasons(r)['shadow.sm']).toContain('shadows');
  });

  it.each([
    [srgb(1, 0, 0), '#ff0000'],
    [{ ...srgb(1, 0, 0), alpha: 0.5 }, '#ff000080'],
    [{ colorSpace: 'hsl', components: [240, 100, 50] }, '#0000ff'],
    [{ colorSpace: 'hwb', components: [0, 0, 0] }, '#ff0000'],
    [{ colorSpace: 'oklch', components: [1, 0, 'none'] }, '#ffffff'],
    [{ colorSpace: 'srgb-linear', components: [0, 0, 1] }, '#0000ff'],
    [{ colorSpace: 'display-p3', components: [1, 0, 0], hex: '#ff1010' }, '#ff1010'],
  ])('reads the color %j', (value, hex) => {
    expect(tokens({ 'a.json': { color: { primary: color('#123456'), border: color(value) } } }).placed.find((p) => p.variable === 'color.border')?.light).toBe(hex);
  });

  it('supports $root, $extends and JSON pointers', () => {
    const r = tokens({
      'a.json': {
        shared: { $type: 'color', red: color(srgb(0.8, 0, 0)), success: { $root: { $value: '#15803d' }, hover: { $value: '#166534' } } },
        color: {
          $type: 'color',
          brand: { $ref: '#/shared/red' },
          success: { $extends: '{shared.success}', hover: { $value: '#14532d' } },
          danger: { $value: '{shared.success.$root}' },
          info: { $value: { colorSpace: 'srgb', components: [{ $ref: '#/shared/red/$value/components/1' }, 0, { $ref: '#/shared/red/$value/components/0' }] } },
        },
      },
    });
    expect(placed(r)).toMatchObject({
      'color.brand': 'color.primary #cc0000',
      'color.success': 'color.success #15803d',
      'color.success.hover': 'color.success-hover #14532d',
      'color.danger': 'color.danger #15803d',
      'color.info': 'color.info #0000cc',
    });
  });

  it('gives back the system it was written from', () => {
    for (const brief of [{ brandColor: '#4f46e5' }, { brandColor: '#ffd400', style: 'friendly', accent: '#0f766e' }] satisfies Brief[] as Brief[]) {
      const system = buildSystem(brief);
      const r = tokens(Object.fromEntries(renderTargets(system, ['dtcg']).map((f) => [f.file, f.content])));
      const [before, after] = [layersOf(system), layersOf(buildSystem(r.brief, r.overrides))];
      for (const mode of ['light', 'dark'] as const) {
        for (const path of before[mode]!.keys()) {
          const hex = (l: typeof before) => (resolveToken(path, [l.base, l[mode]!]).$value as ColorValue).hex;
          if (path.startsWith('color.')) expect(hex(after), `${mode} ${path}`).toBe(hex(before));
        }
      }
      for (const path of ['radius.control', 'radius.lg', 'font.size.xl', 'font.family.sans', 'font.weight.bold']) {
        expect(resolveToken(path, [after.base]).$value, path).toEqual(resolveToken(path, [before.base]).$value);
      }
    }
  });
});

describe('light and dark in token files', () => {
  const light = { color: { primary: color('#0f766e'), bg: color('#ffffff') } };
  const dark = { color: { primary: color('#2dd4bf'), bg: color('#0b1210') } };
  const expected = { 'color.primary': 'color.primary #0f766e | #2dd4bf', 'color.bg': 'color.bg #ffffff | #0b1210' };

  it.each<[string, Files]>([
    ['file names', { 'tokens/light.tokens.json': light, 'tokens/dark.tokens.json': dark }],
    ['camel case file names', { 'lightTheme.json': light, 'darkTheme.json': dark }],
    ['folders', { 'themes/light/color.json': light, 'themes/dark/color.json': dark }],
    ['a dark file on top of a plain one', { 'tokens.json': light, 'tokens.dark.json': dark }],
    ['top groups', { 'a.json': { light, dark } }],
    ['groups inside', { 'a.json': { color: { light: light.color, dark: dark.color } } }],
    ['pairs of tokens', { 'a.json': { color: { primary: { light: color('#0f766e'), dark: color('#2dd4bf') }, bg: { light: color('#ffffff'), dark: color('#0b1210') } } } }],
    ['extensions', { 'a.json': { color: { primary: { ...color('#0f766e'), $extensions: { mode: { light: '#0f766e', dark: '#2dd4bf' } } }, bg: { ...color('#ffffff'), $extensions: { 'com.figma': { modes: { Dark: '#0b1210' } } } } } } }],
    ['Tokens Studio sets', { 'a.json': { 'theme/light': light, 'theme/dark': dark, $metadata: { tokenSetOrder: ['theme/light', 'theme/dark'] } } }],
    ['a resolver with files', {
      't/x.resolver.json': { version: '2025.10', sets: { base: { sources: [{ $ref: './base.json' }] } }, modifiers: { theme: { contexts: { light: [], dark: [{ $ref: 'more/night.json' }] } } }, resolutionOrder: [{ $ref: '#/sets/base' }, { $ref: '#/modifiers/theme' }] },
      't/base.json': light,
      't/more/night.json': dark,
    }],
    ['a resolver with inline sources and a default theme', { 'x.json': { resolutionOrder: [{ type: 'set', name: 'base', sources: [light] }, { type: 'modifier', name: 'theme', contexts: { default: [], dark: [dark] }, default: 'default' }] } }],
  ])('by %s', (_, files) => {
    const r = tokens(files);
    expect(r.modes).toEqual(['light', 'dark']);
    expect(placed(r)).toEqual(expected);
  });

  it('does not take shades for themes', () => {
    const r = tokens({ 'a.json': { color: { primary: { light: color('#5eead4'), main: color('#0f766e'), dark: color('#134e4a') } } } });
    expect(r.modes).toEqual(['light']);
    expect(r.brief.brandColor).toBe('#0f766e');
  });

  it('keeps an alias to the scale of the other theme', () => {
    const r = tokens({ 'a.json': { grey: { light: { 1: color('#fafafa'), 9: color('#777777') }, dark: { 1: color('#101010'), 9: color('#eeeeee') } }, color: { brand: color('#0f766e'), bg: color('{grey.light.1}'), text: color('{grey.dark.1}') } } });
    expect(placed(r)).toMatchObject({ 'color.bg': 'color.bg #fafafa | #fafafa', 'color.text': 'color.fg #101010 | #101010' });
  });

  it('says which variant of a resolver it read', () => {
    const r = tokens({ 'x.json': { resolutionOrder: [{ type: 'set', name: 'a', sources: [light] }, { type: 'modifier', name: 'density', contexts: { compact: [], roomy: [] }, default: 'roomy' }] } });
    expect(r.notes[0]).toBe('"density" can be compact, roomy; this is roomy.');
  });
});

describe('files from Tokens Studio and Style Dictionary', () => {
  it('reads value and type, aliases without the set name, arithmetic and faded colors', () => {
    const r = tokens({
      'tokens.json': {
        Primitives: { colors: { purple: { value: '#744ed4', type: 'color' }, night: { value: '#1a1523', type: 'color' } }, scale: { value: '4', type: 'dimension' } },
        'Light theme': {
          fill: { primary: { value: '{colors.purple}', type: 'color' } },
          text: { default: { value: '{colors.night.value}', type: 'color' }, muted: { value: 'rgba({colors.night}, 0.7)', type: 'color' } },
          surface: { default: { value: '#ffffff', type: 'color', $extensions: { 'studio.tokens': { modify: { type: 'darken' } } } } },
        },
        borderRadius: { sm: { value: '{scale} * 1.5', type: 'borderRadius' }, md: { value: '10', type: 'borderRadius' } },
        fontSizes: { sm: { value: '13', type: 'fontSizes' } },
      },
    });
    expect(placed(r)).toMatchObject({
      'fill.primary': 'color.primary #744ed4',
      'text.default': 'color.fg #1a1523',
      'text.muted': 'color.fg-muted #1a1523b3',
      'borderRadius.sm': 'radius.sm 6px',
      'borderRadius.md': 'radius.md 10px',
      'fontSizes.sm': 'font.size.sm 13px',
    });
    expect(reasons(r)['surface.default']).toContain('modifier');
  });

  it('takes the fonts from text styles when they are nowhere else', () => {
    const style = (fontFamily: string) => ({ $type: 'typography', $value: { fontFamily, fontSize: '16px' } });
    const styles = { heading: { lg: style('Fraunces') }, body: { md: style('Inter'), sm: style('Inter') }, code: style('Fira Code') };
    expect(tokens({ 'a.json': { color: { brand: color('#0f766e') }, text: styles } }).brief.fonts).toEqual({ sans: 'Inter', display: 'Fraunces', mono: '"Fira Code"' });
    expect(tokens({ 'a.json': { color: { brand: color('#0f766e') }, text: styles, font: { family: { body: { $type: 'fontFamily', $value: 'Lato' } } } } }).brief.fonts).toEqual({ sans: 'Lato' });
  });
});

describe('token names the value has to settle', () => {
  it('tells a strong fill from a tint, and an overlay from a hover color', () => {
    const r = tokens({
      'a.json': {
        color: {
          brand: color('#0f766e'),
          'brand-hover': color('#0f766e14'),
          surface: { danger: color('#dc2626'), success: color('#dcfce7') },
          'on-surface': color('#111111'),
          'on-surface-variant': color('#444444'),
          interactive: { neutral: { bg: color('#eeeeee') } },
        },
      },
    });
    expect(placed(r)).toMatchObject({
      'color.surface.danger': 'color.danger #dc2626',
      'color.surface.success': 'color.success-subtle #dcfce7',
      'color.on-surface': 'color.fg #111111',
      'color.on-surface-variant': 'color.fg-muted #444444',
    });
    expect(reasons(r)).toMatchObject({ 'color.brand-hover': expect.stringContaining('see-through'), 'color.interactive.neutral.bg': expect.stringContaining('name') });
  });
});

it('does not take the main background for the brand color', () => {
  const r = tokens({ 'a.json': { bg: { primary: color('#ffffff'), secondary: color('#f5f5f5'), 'brand-solid': color('#7f56d9') }, text: { primary: color('#181d27'), secondary: color('#414651') } } });
  expect(r.brief.brandColor).toBe('#7f56d9');
  expect(placed(r)).toMatchObject({ 'bg.primary': 'color.bg #ffffff', 'bg.secondary': 'color.surface-muted #f5f5f5', 'text.primary': 'color.fg #181d27', 'text.secondary': 'color.fg-muted #414651' });
});

describe('token files that cannot be read', () => {
  it.each<[string, Files, string]>([
    ['broken JSON', { 'a.json': '{"a":' }, 'a.json is not valid JSON'],
    ['no tokens', { 'package.json': { name: 'x' } }, 'No design tokens'],
    ['no brand color', { 'a.json': { color: { blue: { 500: color('#0000ff') } } } }, 'Found 1 token but none that is clearly the brand color'],
    ['a missing part', { 'x/a.json': { resolutionOrder: [{ type: 'set', name: 'a', sources: [{ $ref: '../b.json' }] }] } }, 'takes tokens from ../b.json'],
    ['a group that extends itself', { 'a.json': { a: { $extends: '{b}' }, b: { $extends: '{a}', c: color('#fff') } } }, 'extends itself'],
    ['too many tokens', { 'a.json': Object.fromEntries(Array.from({ length: 20_001 }, (_, i) => [`t${i}`, color('#fff')])) }, 'above 20000'],
    ['endless nesting', { 'a.json': `${'{"a":'.repeat(5000)}{}${'}'.repeat(5000)}` }, 'more than 40 deep'],
  ])('explains %s', (_, files, message) => {
    expect(() => tokens(files)).toThrow(message);
  });

  it('names tokens, not variables, in what it reports', () => {
    const r = tokens({ 'a.json': { color: { brand: color('#0f766e'), bg: color('{color.gone}'), border: color('{color.surface}'), surface: color('{color.border}') } } });
    expect(reasons(r)).toMatchObject({ 'color.bg': 'uses color.gone, which these files do not set', 'color.border': 'refers to itself' });
    expect(JSON.stringify([r.placed, r.unplaced, r.notes])).not.toContain('--');
  });

  it('is quick with files that multiply', () => {
    const doubling = Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`g${i}`, i < 40 ? { x: { $extends: `{g${i + 1}}` }, y: { $extends: `{g${i + 1}}` } } : {}]));
    const sets = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`s${i}`, { sources: i < 39 ? [{ $ref: `#/sets/s${i + 1}` }, { $ref: `#/sets/s${i + 1}` }] : [] }]));
    const fanout = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, { $ref: '#/a/$value' }]));
    const start = performance.now();
    expect(() => tokens({ 'a.json': doubling })).toThrow();
    expect(() => tokens({ 'a.json': { sets, resolutionOrder: [{ $ref: '#/sets/s0' }] } })).toThrow('too many');
    tokens({ 'a.json': { a: { $value: fanout }, color: { brand: color('#0f766e') } } });
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

it('lists the files a resolver needs, next to where it is', () => {
  const json = { sets: { a: { sources: [{ $ref: './base.json' }, { $ref: '../shared/x.json#/sets/y' }, { $ref: '#/sets/b' }, { $ref: 'https://example.com/a.json' }] } }, resolutionOrder: [{ $ref: '#/sets/a' }] };
  expect(resolverFiles({ file: 'tokens/a.resolver.json', text: JSON.stringify(json) })).toEqual(['tokens/base.json', 'shared/x.json']);
  expect(resolverFiles({ file: 'a.json', text: '{"color":{}}' })).toEqual([]);
});
