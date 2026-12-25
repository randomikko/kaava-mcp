import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderTargets } from '../src/emit/index.js';
import { MUI_COLORS } from '../src/emit/mui.js';
import { mix, wcag } from '../src/engine/color.js';
import { buildSystem, layersOf } from '../src/engine/resolve.js';
import type { Brief } from '../src/schema.js';
import { styles } from '../src/style.js';
import { colorCss, resolveToken, type ColorValue } from '../src/tokens.js';

let dir: string;
let count = 0;
beforeAll(async () => void (dir = await mkdtemp(path.join(tmpdir(), 'kaava-mui-'))));
afterAll(() => rm(dir, { recursive: true, force: true }));

const emit = (brief: Brief): string => renderTargets(buildSystem(brief), ['mui'])[0]!.content;

/** Runs the emitted file with a `createTheme` that returns the options it was given. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(content: string): Promise<any> {
  const file = path.join(dir, `theme${count++}.ts`);
  await writeFile(file, content.replace(/^import \{ createTheme.*$/m, 'const createTheme = (options: any) => options;').replace(/^import type.*$/m, ''));
  return (await import(file)).theme;
}

const COLORS = ['primary', 'secondary', 'error', 'warning', 'info', 'success'];

/** Pairs MUI's components draw with this palette that fall short of their WCAG ratio. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function failures(theme: any): string[] {
  const out: string[] = [];
  for (const [mode, { palette: p }] of Object.entries<any>(theme.colorSchemes)) {
    const check = (what: string, fg: string, bg: string, min: number): void => {
      const ratio = wcag(fg, bg);
      if (ratio < min) out.push(`${mode}: ${what} (${ratio.toFixed(2)} < ${min})`);
    };
    const surfaces = Object.entries<string>(p.background);
    for (const [name, bg] of surfaces) {
      check(`text on ${name}`, p.text.primary, bg, 4.5);
      check(`secondary text on ${name}`, p.text.secondary, bg, 4.5);
      for (const c of COLORS) check(`${c} text on ${name}`, p[c].text, bg, 4.5);
      if (name === 'muted') continue;
      check(`input border on ${name}`, p.borderStrong, bg, 3);
      check(`focus ring on ${name}`, p.ring, bg, 3);
      check(`switch track on ${name}`, mix(p.common.onBackground, bg, theme.colorSchemes[mode].opacity.switchTrack), bg, 3);
      // Text and outlined buttons tint themselves with main while hovered.
      for (const c of COLORS) check(`hovered ${c} button on ${name}`, p[c].text, mix(p[c].main, bg, mode === 'dark' ? 0.08 : 0.04), 4.5);
    }
    for (const c of COLORS) {
      check(`${c} button`, p[c].contrastText, p[c].main, 4.5);
      check(`hovered ${c} button`, p[c].contrastText, p[c].dark, 4.5);
      check(`selected ${c}`, p[c].onSubtle, p[c].subtle, 4.5);
    }
    for (const c of ['error', 'warning', 'info', 'success']) {
      check(`${c} alert`, p.Alert[`${c}Color`], p.Alert[`${c}StandardBg`], 4.5);
      check(`filled ${c} alert`, p.Alert[`${c}FilledColor`], p.Alert[`${c}FilledBg`], 4.5);
    }
    check('snackbar', p.SnackbarContent.color, p.SnackbarContent.bg, 4.5);
    check('tooltip', p.background.default, p.Tooltip.bg, 4.5);
    check('avatar', p.background.default, p.Avatar.defaultBg, 4.5);
    check('hovered inherit button', p.text.primary, p.Button.inheritContainedHoverBg, 4.5);
  }
  return out;
}

describe('mui', () => {
  it('fills the palette from the roles, in both themes', async () => {
    const system = buildSystem({ brandColor: '#ffd400' });
    const layers = layersOf(system);
    const theme = await load(renderTargets(system, ['mui'])[0]!.content);
    for (const mode of ['light', 'dark'] as const) {
      for (const [entry, role] of MUI_COLORS) {
        const value = entry.split('.').reduce((node, key) => node[key], theme.colorSchemes[mode].palette);
        expect(value, `${mode} ${entry}`).toBe(colorCss(resolveToken(role, [layers.base, layers[mode]!]).$value as ColorValue));
      }
    }
    expect(theme.colorSchemes.light.palette.primary.main).toBe('#ffd400');
    expect(theme.cssVariables).toEqual({ colorSchemeSelector: 'class' });
    expect(theme.colorSchemes.dark.overlays).toEqual(Array(25).fill('none'));
    expect(theme.shadows).toHaveLength(25);
  });

  it('every variable the component styles read is in the palette', () => {
    const content = emit({ brandColor: '#4f46e5' });
    const known = new Set(MUI_COLORS.map(([entry]) => `--mui-palette-${entry.replace('.', '-')}`));
    const used = [...content.matchAll(/var\((--mui-[\w-]+)\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((v) => !known.has(v))).toEqual([]);
  });

  it('keeps contrast for any brand color in every style', async () => {
    const brands = ['#4f46e5', '#ffd400', '#a7f3d0', '#e11d48', '#111111', '#ffffff', '#808080', '#0ea5e9'];
    const cases = styles().flatMap(({ id }) => brands.map((brandColor) => ({ style: id, brandColor }) as Brief));
    const found = await Promise.all(cases.map(async (brief) => failures(await load(emit(brief))).map((f) => `${brief.style} ${brief.brandColor} ${f}`)));
    expect(found.flat()).toEqual([]);
  });

  it('a pill-shaped control does not turn cards, menus and text areas into pills', async () => {
    const theme = await load(emit({ brandColor: '#4f46e5', radius: 'full' }));
    expect(theme.shape.borderRadius).toBeLessThan(100);
    expect(theme.components.MuiPaper.styleOverrides.rounded.borderRadius).toBeLessThan(100);
    expect(theme.components.MuiButton.styleOverrides.root.borderRadius).toBe(9999);
    expect(theme.components.MuiOutlinedInput.styleOverrides.root.variants[0]).toEqual({ props: { multiline: false }, style: { borderRadius: 9999 } });
  });

  it('light-only systems have no dark theme and no switch for it', async () => {
    const content = emit({ brandColor: '#4f46e5', darkMode: false });
    const theme = await load(content);
    expect(Object.keys(theme.colorSchemes)).toEqual(['light']);
    expect(theme.cssVariables).toBe(true);
    expect(content).not.toMatch(/Overlays|useColorScheme/);
  });

  it('keeps font names with quotes inside their strings', async () => {
    const theme = await load(emit({ brandColor: '#4f46e5', fonts: { sans: "Bob's Sans", display: 'Two Words' } }));
    expect(theme.typography.fontFamily).toContain("Bob's Sans");
    expect(theme.typography.h1.fontFamily).toContain('"Two Words"');
    expect(theme.typography.button.textTransform).toBe('none');
  });
});
