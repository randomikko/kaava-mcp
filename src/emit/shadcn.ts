import { mix, oklch, wcag } from '../engine/color.js';
import type { KaavaSystem, Layers } from '../engine/resolve.js';
import { cssValue, lookup, resolveToken, type ColorValue, type Dimension, type Flat } from '../tokens.js';
import { HEADER } from './names.js';

/**
 * shadcn/ui variable -> Kaava semantic color role. Pairs follow shadcn's `x` / `x-foreground` convention.
 * shadcn's `accent` is not a brand color: it is the quiet fill behind a hovered or open menu item.
 */
export const SHADCN_COLORS: readonly (readonly [variable: string, role: string])[] = [
  ['background', 'color.bg'],
  ['foreground', 'color.fg'],
  ['card', 'color.surface'],
  ['card-foreground', 'color.fg'],
  ['popover', 'color.surface'],
  ['popover-foreground', 'color.fg'],
  ['primary', 'color.primary'],
  ['primary-foreground', 'color.on-primary'],
  ['secondary', 'color.surface-muted'],
  ['secondary-foreground', 'color.fg'],
  ['muted', 'color.surface-muted'],
  ['muted-foreground', 'color.fg-muted'],
  ['accent', 'color.surface-muted'],
  ['accent-foreground', 'color.fg'],
  ['destructive', 'color.danger'],
  ['destructive-foreground', 'color.on-danger'],
  ['border', 'color.border'],
  ['input', 'color.border-strong'],
  ['ring', 'color.ring'],
  ['chart-1', 'color.primary'],
  ['chart-2', 'color.info'],
  ['chart-3', 'color.success'],
  ['chart-4', 'color.warning'],
  ['chart-5', 'color.accent'],
  ['sidebar', 'color.surface'],
  ['sidebar-foreground', 'color.fg'],
  ['sidebar-primary', 'color.primary'],
  ['sidebar-primary-foreground', 'color.on-primary'],
  ['sidebar-accent', 'color.surface-muted'],
  ['sidebar-accent-foreground', 'color.fg'],
  ['sidebar-border', 'color.border'],
  ['sidebar-ring', 'color.ring'],
];

/** Variables that become Tailwind color utilities (`bg-primary`, `text-muted-foreground`, ...). */
const THEME_COLORS = SHADCN_COLORS.map(([variable]) => variable);

/** Trim trailing zeros: `0.55` rather than `0.5500`. */
const num = (n: number): string => String(Number(n.toFixed(4)));

/** shadcn's own defaults are OKLCH, and Kaava computes in OKLCH, so the values go through without a hex round trip. */
function oklchCss(c: ColorValue): string {
  const [l, chroma, h] = c.components;
  const alpha = c.alpha !== undefined && c.alpha < 1 ? ` / ${num(Math.max(0, c.alpha))}` : '';
  return `oklch(${num(l)} ${num(chroma)} ${num(h)}${alpha})`;
}

/** The strongest tint of itself that shadcn puts behind resting `destructive` text (10% in light, 20% in dark). */
const DESTRUCTIVE_TINT = 0.2;

/**
 * shadcn uses `destructive` as text on a tint of itself (buttons, badges), where Kaava's danger fill can fall
 * short of 4.5:1. Move its lightness away from the surfaces, keeping hue and chroma, until that text passes.
 */
function destructive(danger: ColorValue, surfaces: string[], dark: boolean): ColorValue {
  const passes = (c: ColorValue): boolean =>
    surfaces.every((s) => wcag(c.hex, s) >= 4.5 && wcag(c.hex, mix(c.hex, s, DESTRUCTIVE_TINT)) >= 4.5);
  const [l, chroma, h] = danger.components;
  let candidate = danger;
  for (let i = 1; !passes(candidate); i++) {
    const next = l + (dark ? 0.01 : -0.01) * i;
    if (next <= 0 || next >= 1) return danger;
    candidate = oklch(next, chroma, h);
  }
  return candidate;
}

function colorBlock(system: KaavaSystem, scope: Flat[], dark: boolean, indent: string): string[] {
  const resolve = (role: string): ColorValue => {
    const token = resolveToken(role, scope);
    if (token.$type !== 'color') throw new Error(`Token "${role}" is not a color`);
    return token.$value as ColorValue;
  };
  // A danger color someone set, or imported from a theme of theirs, is theirs to decide.
  const chosen = ['color.danger', `${dark ? 'dark' : 'light'}:color.danger`].some((key) => system.overrides?.[key] !== undefined);
  const surfaces = ['color.bg', 'color.surface'].map((role) => resolve(role).hex);
  return SHADCN_COLORS.map(([variable, role]) => {
    const value = variable === 'destructive' && !chosen ? destructive(resolve(role), surfaces, dark) : resolve(role);
    return `${indent}--${variable}: ${oklchCss(value)};`;
  });
}

/** shadcn derives every corner from one `--radius`. A pill-shaped control would turn every card into a pill too, so it falls back to the largest corner. */
function baseRadius(layers: Layers): string {
  const scope = [layers.base];
  const control = resolveToken('radius.control', scope);
  const pill = (control.$value as Dimension).unit === 'px' && (control.$value as Dimension).value >= 100;
  return cssValue(resolveToken(pill ? 'radius.xl' : 'radius.control', scope), () => '');
}

function fontLines(layers: Layers, indent: string): string[] {
  const out: string[] = [];
  for (const [name, family] of [['sans', 'sans'], ['heading', 'display'], ['mono', 'mono']] as const) {
    const token = lookup(`font.family.${family}`, [layers.base]);
    if (token) out.push(`${indent}--font-${name}: ${cssValue(resolveToken(`font.family.${family}`, [layers.base]), () => '')};`);
  }
  return out;
}

/**
 * The theme variables shadcn/ui components read, with Kaava's contrast-checked roles filled in for light and dark.
 * Colors are fully resolved (no `var()` chains) so the file works pasted over a `globals.css` from `shadcn init`.
 */
export function emitShadcn(system: KaavaSystem, layers: Layers): string {
  const lightScope = [layers.base, layers.light];
  const darkScope = layers.dark ? [layers.base, layers.dark] : undefined;
  return [
    `/* ${HEADER(system.name)}`,
    ' *',
    ' * For shadcn/ui on Tailwind v4. Run `npx shadcn@latest init` first, then delete the :root, .dark and',
    ' * @theme inline blocks from your main stylesheet and `@import` this file after its other imports. While',
    ' * those blocks are still there, they come later and win.',
    // Without the line, Tailwind's own `dark:` follows the OS, which a light-only system must not.
    darkScope ? ' * Delete the `@custom-variant dark` line too: this file has its own.' : ' * Keep the `@custom-variant dark` line: this system is light-only.',
    ...(darkScope ? [' * Dark mode applies under .dark or [data-theme="dark"].'] : []),
    ' * The foreground and background pairs keep the contrast Kaava audits.',
    ' */',
    ...(darkScope ? ['@custom-variant dark (&:is(.dark *, [data-theme="dark"] *));', ''] : []),
    ':root {',
    '  color-scheme: light;',
    `  --radius: ${baseRadius(layers)};`,
    ...colorBlock(system, lightScope, false, '  '),
    '}',
    '',
    ...(darkScope
      ? [':root[data-theme="dark"],', '.dark {', '  color-scheme: dark;', ...colorBlock(system, darkScope, true, '  '), '}', '']
      : []),
    '@theme inline {',
    '  --radius-sm: calc(var(--radius) * 0.6);',
    '  --radius-md: calc(var(--radius) * 0.8);',
    '  --radius-lg: var(--radius);',
    '  --radius-xl: calc(var(--radius) * 1.4);',
    '  --radius-2xl: calc(var(--radius) * 1.8);',
    '  --radius-3xl: calc(var(--radius) * 2.2);',
    '  --radius-4xl: calc(var(--radius) * 2.6);',
    ...fontLines(layers, '  '),
    ...THEME_COLORS.map((variable) => `  --color-${variable}: var(--${variable});`),
    '}',
    '',
  ].join('\n');
}
