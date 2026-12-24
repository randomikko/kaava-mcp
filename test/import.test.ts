import { describe, expect, it } from 'vitest';
import { auditContrast } from '../src/audit.js';
import { renderTargets } from '../src/emit/index.js';
import { wcag } from '../src/engine/color.js';
import { buildSystem, layersOf } from '../src/engine/resolve.js';
import { importTheme, type ImportOptions, type ImportResult } from '../src/import/index.js';
import { readQuantity } from '../src/import/css.js';
import { resolveToken, type ColorValue } from '../src/tokens.js';

const theme = (text: string, options?: ImportOptions, file = 'theme.css'): ImportResult => importTheme([{ file, text }], options);
/** `--variable` -> token path. */
const tokens = (r: ImportResult): Record<string, string> => Object.fromEntries(r.placed.map((p) => [p.variable, p.token]));
const reasons = (r: ImportResult): Record<string, string> => Object.fromEntries(r.unplaced.flatMap((u) => u.variables.map((v) => [v, u.reason])));
const hex = (r: ImportResult, role: string, mode: 'light' | 'dark' = 'light'): string => {
  const layers = layersOf(buildSystem(r.brief, r.overrides));
  return (resolveToken(`color.${role}`, [layers.base, layers[mode]!]).$value as ColorValue).hex;
};

const SHADCN = `
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));
:root {
  --background: oklch(0.985 0.004 95); --foreground: oklch(0.28 0.02 95);
  --card: oklch(1 0 0); --card-foreground: oklch(0.28 0.02 95);
  --primary: oklch(0.45 0.12 250); --primary-foreground: oklch(0.99 0 0);
  --secondary: oklch(0.95 0.01 95); --muted: oklch(0.94 0.01 95); --muted-foreground: oklch(0.45 0.02 95);
  --accent: oklch(0.94 0.01 95); --destructive: oklch(0.6 0.23 27);
  --border: oklch(0.9 0.01 95); --input: oklch(0.6 0.01 95); --ring: oklch(0.45 0.12 250);
  --chart-1: oklch(0.6 0.2 30); --radius: 0.75rem;
}
.dark {
  --background: oklch(0.2 0.01 95); --foreground: oklch(0.93 0.01 95); --card: oklch(0.24 0.01 95);
  --primary: oklch(0.75 0.1 250); --primary-foreground: oklch(0.2 0.02 250);
  --muted: oklch(0.29 0.01 95); --muted-foreground: oklch(0.75 0.01 95); --destructive: oklch(0.65 0.2 25);
  --border: oklch(1 0 0 / 10%); --input: oklch(0.6 0.01 95); --ring: oklch(0.75 0.1 250);
}
@theme inline {
  --color-background: var(--background); --color-primary: var(--primary);
  --font-sans: "Inter", sans-serif;
  --radius-sm: calc(var(--radius) - 4px); --radius-lg: var(--radius);
}`;

describe('importing a shadcn/ui theme', () => {
  const result = theme(SHADCN);

  it('recognizes it and places its variables', () => {
    expect(result).toMatchObject({ format: 'shadcn', modes: ['light', 'dark'] });
    expect(tokens(result)).toMatchObject({
      '--background': 'color.bg',
      '--card': 'color.surface',
      '--muted': 'color.surface-muted',
      '--muted-foreground': 'color.fg-muted',
      '--destructive': 'color.danger',
      '--input': 'color.border-strong',
      '--font-sans': 'font.family.sans',
      '--radius': 'radius.control',
    });
    expect(reasons(result)['--chart-1']).toMatch(/chart/);
    // Tailwind's alias of a variable is not a second variable.
    expect(JSON.stringify(result)).not.toContain('--color-background');
  });

  it('emits the same theme again', () => {
    const [emitted] = renderTargets(buildSystem(result.brief, result.overrides), ['shadcn']);
    const again = theme(emitted!.content);
    const colors = (r: ImportResult) => Object.fromEntries(r.placed.filter((p) => p.token.startsWith('color.')).map((p) => [p.token, [p.light, p.dark]]));
    expect(colors(again)).toMatchObject(colors(result));
    expect(emitted!.content).toContain('--radius: 0.75rem;');
  });

  it('works out calc() and leaves the corners in order', () => {
    expect(result.overrides).toMatchObject({ 'radius.sm': '0.5rem', 'radius.md': '0.6rem', 'radius.xl': '1.05rem', 'radius.control': '{radius.lg}', 'radius.surface': '{radius.xl}' });
  });

  it('reads colors stored as bare channels', () => {
    const old = theme(':root { --background: 0 0% 100%; --foreground: 240 10% 4%; --primary: 221 83% 53%; --primary-foreground: 0 0% 98%; --radius: ; }');
    expect(old.brief.brandColor).toBe('#2463eb');
    expect(reasons(old)['--radius']).toMatch(/not one Kaava can read/);
  });
});

describe('importing CSS variables', () => {
  it('goes by the words in a name, in any style and with any prefix', () => {
    const r = theme(`:root {
      --acme-brand: #0f766e; --acme-text-color: #1c1917; --acme-textMuted: #57534e; --acme-bg-page: #fffdf8;
      --acme-error: #b91c1c; --acme-border-input: #78716c; --acme-link: #0f766e; --acme-on-brand: #ffffff;
      --acme-border-radius: 6px; --acme-font-size-sm: 13px; --acme-font-body: Inter, sans-serif; --acme-duration-fast: .1s;
    }`);
    expect(tokens(r)).toEqual({
      '--acme-brand': 'color.primary',
      '--acme-text-color': 'color.fg',
      '--acme-textMuted': 'color.fg-muted',
      '--acme-bg-page': 'color.bg',
      '--acme-error': 'color.danger',
      '--acme-border-input': 'color.border-strong',
      '--acme-link': 'color.primary-text',
      '--acme-on-brand': 'color.on-primary',
      '--acme-border-radius': 'radius.control',
      '--acme-font-size-sm': 'font.size.sm',
      '--acme-font-body': 'font.family.sans',
      '--acme-duration-fast': 'duration.fast',
    });
    expect(r.overrides).toMatchObject({ 'radius.md': '6px', 'duration.fast': '100ms' });
  });

  it('does not guess at names it only half understands', () => {
    const r = theme(':root { --primary: #0f766e; --button-primary-bg-active: #0b5a54; --primary-dark: #115e59; --z-modal: 100; --space-md: 14px; --shadow-md: 0 2px 4px #0003; }');
    expect(Object.keys(tokens(r))).toEqual(['--primary']);
    expect(reasons(r)).toMatchObject({ '--button-primary-bg-active': expect.stringMatching(/name/), '--space-md': expect.stringMatching(/4px/), '--shadow-md': expect.stringMatching(/style/) });
  });

  it('lets the value decide what an ambiguous name means', () => {
    expect(tokens(theme(':root { --primary: #0f766e; --bg: #fff; --muted: #64748b; }'))['--muted']).toBe('color.fg-muted');
    expect(tokens(theme(':root { --primary: #0f766e; --bg: #fff; --muted: #f1f5f9; }'))['--muted']).toBe('color.surface-muted');
    expect(tokens(theme(':root { --brand: #0f766e; --bg: #fff; --text-primary: #18181b; }'))['--text-primary']).toBe('color.fg');
    expect(tokens(theme(':root { --brand: #0f766e; --bg: #fff; --text-primary: #0f766e; }'))['--text-primary']).toBe('color.primary-text');
    expect(tokens(theme(':root { --primary: #0f766e; --bg: #fff; --primary-text: #ffffff; }'))['--primary-text']).toBe('color.on-primary');
    // Named like text and like a surface, but neither could be used as one.
    expect(tokens(theme(':root { --primary: #0f766e; --bg: #fff; --text-soft: #e5e7eb; --secondary-background: #334155; }'))).not.toHaveProperty('--text-soft');
    expect(tokens(theme(':root { --primary: #0f766e; --bg: #fff; --secondary-background: #334155; }'))).not.toHaveProperty('--secondary-background');
  });

  it('keeps every hex color exactly', () => {
    const r = theme(':root { --primary: #00c3ce; --success: #00d6d6; --bg: #fefdfc; }');
    expect([r.brief.brandColor, hex(r, 'primary'), hex(r, 'success'), hex(r, 'bg')]).toEqual(['#00c3ce', '#00c3ce', '#00d6d6', '#fefdfc']);
  });

  it('takes over color scales, and finds the brand color in one', () => {
    const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
    const scale = (name: string, hue: number) => steps.map((s, i) => `--color-${name}-${s}: oklch(${0.97 - i * 0.07} 0.1 ${hue});`).join('');
    const r = theme(`@theme { ${scale('brand', 300)} ${scale('sand', 80)} --color-surface: var(--color-sand-50); }`);
    expect(r.format).toBe('tailwind');
    expect(tokens(r)).toMatchObject({ '--color-brand-500': 'palette.primary.500', '--color-sand-900': 'palette.neutral.900' });
    expect(r.brief.brandColor).toBe(r.overrides['palette.primary.500']);
    expect(r.notes.join()).toMatch(/step 500 of the brand scale/);
  });

  it('fills in type sizes without breaking their order', () => {
    const r = theme(':root { --primary: #0f766e; --text-base: 1rem; --text-xl: 2.5rem; }');
    const layers = layersOf(buildSystem(r.brief, r.overrides));
    const sizes = ['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl'].map((s) => (resolveToken(`font.size.${s}`, [layers.base]).$value as { value: number }).value);
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(new Set(sizes).size).toBe(sizes.length);
  });

  it('says what to pass when there is no brand color', () => {
    expect(() => theme(':root { --bg: #fff; --highlight: #ff0066; }')).toThrow(/brandColor.*--highlight \(#ff0066\)/s);
    expect(theme(':root { --bg: #fff; --highlight: #ff0066; }', { brandColor: '#ff0066' }).brief.brandColor).toBe('#ff0066');
    expect(theme(':root { --bg: #fff; --links: #0076d1; }').brief.brandColor).toBe('#0076d1');
  });

  it('replaces the brand color found with the one asked for', () => {
    const r = theme(':root { --primary: #0f766e; }', { brandColor: '#7c3aed' });
    expect(hex(r, 'primary')).toBe('#7c3aed');
    expect(reasons(r)['--primary']).toMatch(/you chose another/);
  });
});

describe('themes and selectors', () => {
  const LIGHT = '--primary: #0f766e; --bg: #ffffff;';
  const DARK = '--primary: #2dd4bf; --bg: #0b1210;';

  it.each([
    ['.dark'],
    [':root.dark'],
    ['[data-theme="dark"]'],
    ["html[data-bs-theme='dark']"],
    [':where(.dark)'],
    ['.dark-mode'],
    ['.dark, .dark-card'],
  ])('reads %s as the dark theme', (selector) => {
    const r = theme(`:root { ${LIGHT} } ${selector} { ${DARK} }`);
    expect([hex(r, 'bg'), hex(r, 'bg', 'dark'), hex(r, 'primary', 'dark')]).toEqual(['#ffffff', '#0b1210', '#2dd4bf']);
  });

  it('reads media queries, layers, nesting and light-dark()', () => {
    const media = theme(`:root { ${LIGHT} } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }`);
    const nested = theme(`@layer base { :root { ${LIGHT} &.dark { ${DARK} } } }`);
    const both = theme(':root { --primary: light-dark(#0f766e, #2dd4bf); --bg: light-dark(#ffffff, #0b1210); }');
    for (const r of [media, nested, both]) expect([hex(r, 'bg'), hex(r, 'bg', 'dark')]).toEqual(['#ffffff', '#0b1210']);
  });

  it('leaves components, conditions and other themes out', () => {
    const r = theme(`:root { ${LIGHT} } .card, .dark .card { --bg: red; } .navbar[data-theme=dark] { --bg: red; } [type=search] { --bg: red; }
      @media (min-width: 60rem) { :root { --bg: red; } } [data-theme="ocean"] { --bg: blue; }`);
    expect([hex(r, 'bg'), r.modes]).toEqual(['#ffffff', ['light']]);
    expect(r.brief.darkMode).toBe(false);
    expect(r.notes.join()).toMatch(/\[data-theme="ocean"\]/);
  });

  it('reads the one theme of a daisyUI file, and tells which theme it is', () => {
    const r = theme('@plugin "daisyui/theme" { name: "night"; color-scheme: dark; --color-base-100: #14181c; --color-base-content: #e8eaed; --color-primary: #7dd3fc; --color-primary-content: #082f49; }');
    expect(r.modes).toEqual(['dark']);
    expect(tokens(r)).toMatchObject({ '--color-base-100': 'color.bg', '--color-base-content': 'color.fg', '--color-primary-content': 'color.on-primary' });
    expect(() => theme('[data-theme="a"] { --primary: red; } [data-theme="b"] { --primary: blue; }')).toThrow(/2 named themes/);
  });

  it('knows a page that is dark by default', () => {
    expect(theme(`:root { ${DARK} }`).modes).toEqual(['dark']);
    expect(theme(`:root { ${DARK} } .light { ${LIGHT} }`).modes).toEqual(['light', 'dark']);
  });

  it('is not thrown off by comments, strings and SCSS', () => {
    const r = theme(`// don't trip on this { \n:root { /* --bg: red; } */ --primary: #0f766e; --sep: "};"; --bg: #fafafa; }`, {}, 'theme.scss');
    expect(hex(r, 'bg')).toBe('#fafafa');
  });

  it('says why a value could not be read', () => {
    const r = theme(':root { --primary: #0f766e; --font-sans: var(--font-geist); --bg: var(--fg); --fg: var(--bg); --surface: blur(4px); --accent: rgb(1px 2px 3px); }');
    expect(reasons(r)).toMatchObject({ '--font-sans': expect.stringMatching(/uses --font-geist, which these files do not set/), '--bg': expect.stringMatching(/itself/) });
    expect(Object.keys(tokens(r))).toEqual(['--primary']);
  });

  it('points at the stylesheet that was imported', () => {
    expect(() => theme('@import "./tokens.css"; body { margin: 0 }')).toThrow(/\.\/tokens\.css/);
  });
});

describe('contrast of an imported theme', () => {
  const PALE = ':root { --primary: #1e9df1; --on-primary: #ffffff; --bg: #ffffff; --text: #111111; --text-muted: #9ca3af; } .dark { --bg: #000000; --text: #eeeeee; --text-muted: #555555; }';

  it('keeps failing colors and reports them, or moves them on request', () => {
    const kept = theme(PALE);
    expect(kept.problems.map((p) => `${p.mode} ${p.fg}`)).toEqual(['light fg-muted', 'light on-primary', 'dark fg-muted', 'dark on-primary']);
    expect(hex(kept, 'fg-muted')).toBe('#9ca3af');

    const fixed = theme(PALE, { fixContrast: true });
    expect(fixed.problems).toEqual([]);
    expect(fixed.fixed).toHaveLength(4);
    expect(auditContrast(layersOf(buildSystem(fixed.brief, fixed.overrides))).filter((c) => !c.pass)).toEqual([]);
    // White text stays white: the button gets deeper.
    expect(hex(fixed, 'on-primary')).toBe('#ffffff');
    expect(hex(fixed, 'primary')).not.toBe('#1e9df1');
  });

  it('chooses the missing roles so that they never add a failure', () => {
    let seed = 11;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const names = ['bg', 'surface', 'surface-muted', 'text', 'text-muted', 'border-strong', 'focus-ring', 'primary-hover', 'on-primary', 'accent', 'on-accent', 'danger', 'success', 'primary-text', 'danger-subtle'];
    const block = (dark: boolean) =>
      ['primary', ...names.filter(() => random() < 0.5)]
        .map((n) => {
          const l = /^(?:bg|surface)/.test(n) ? (dark ? 0.12 : 0.88) + random() * 0.12 : random();
          return `--${n}: oklch(${l} ${random() * (/^(?:bg|surface|text)/.test(n) ? 0.03 : 0.25)} ${random() * 360});`;
        })
        .join('');
    for (let i = 0; i < 150; i++) {
      const css = `:root { ${block(false)} } .dark { ${block(true)} }`;
      const r = theme(css);
      const own = new Set(r.placed.map((p) => p.token));
      for (const c of auditContrast(layersOf(buildSystem(r.brief, r.overrides))).filter((x) => !x.pass && !own.has(`color.${x.fg}`))) {
        // Only when the theme's own fill and hover are so far apart that no text works on both.
        expect(c.fg, css).toMatch(/^on-/);
        const fills = [c.fg.slice(3), `${c.fg.slice(3)}-hover`].map((role) => hex(r, role, c.mode));
        for (const text of ['#ffffff', '#000000']) expect(fills.every((f) => wcag(text, f) >= 4.5), css).toBe(false);
      }
    }
  });
});

it('survives a corner without a unit', () => {
  const r = theme(':root { --primary: #0f766e; --radius-sm: 5; }');
  expect(reasons(r)['--radius-sm']).toContain('not one Kaava can read');
});

describe('reading values', () => {
  it.each([
    ['calc(0.625rem * 0.6)', '0.375rem'],
    ['calc(0.5rem - 2px)', '0.375rem'],
    ['calc(calc(8px * 1) + 4px)', '12px'],
    ['calc(1.25 / 0.875)', '1.4286'],
    ['.2s', '200ms'],
    ['-0.02em', '-0.02em'],
  ])('%s is %s', (css, expected) => {
    const q = readQuantity(css)!;
    expect(`${q.value}${q.unit}`).toBe(expected);
  });
  it.each(['50%', 'calc(100% - 2px)', 'calc(1px * 2px)', '10px 20px', 'auto', 'calc(1px', 'min(1px, 2px)', 'calc(1px / 0)'])('leaves %s alone', (css) => {
    expect(readQuantity(css)).toBeUndefined();
  });

  it('stays fast on hostile input', () => {
    const start = performance.now();
    const chain = Array.from({ length: 60 }, (_, i) => `--v${i + 1}: var(--v${i}) var(--v${i});`).join('');
    for (const css of [
      `:root { --primary: red; --v0: a; ${chain} }`,
      `:root { --primary: red; --a: ${'var(--z,'.repeat(20000)}red${')'.repeat(20000)} }`,
      `:root { --primary: red; --radius: ${'calc('.repeat(50000)}1px }`,
      `:root { --primary: red; } ${'/*'.repeat(200000)}`,
      `${':root{'.repeat(50000)}--primary: red`,
    ]) {
      try {
        theme(css);
      } catch (err) {
        expect((err as Error).message).toMatch(/No theme variables/);
      }
    }
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
