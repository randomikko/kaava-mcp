import type { KaavaSystem, Layers } from '../engine/resolve.js';
import { colorCss, cssValue, resolveToken, type ColorValue, type Dimension, type Duration, type Flat } from '../tokens.js';
import { HEADER } from './names.js';

/** MUI's name for each colored role. `secondary` is a second brand color there, which is Kaava's accent. */
const COLORS = [
  ['primary', 'primary'],
  ['secondary', 'accent'],
  ['error', 'danger'],
  ['warning', 'warning'],
  ['info', 'info'],
  ['success', 'success'],
] as const;

/** Palette entry -> Kaava semantic color role. MUI turns each entry into a CSS variable, see `muiVar`. */
export const MUI_COLORS: readonly (readonly [entry: string, role: string])[] = [
  ['background.default', 'color.bg'],
  ['background.paper', 'color.surface'],
  ['background.muted', 'color.surface-muted'],
  ['text.primary', 'color.fg'],
  ['text.secondary', 'color.fg-muted'],
  ['divider', 'color.border'],
  ['borderStrong', 'color.border-strong'],
  ['ring', 'color.ring'],
  ...COLORS.flatMap(([color, role]) => [
    [`${color}.main`, `color.${role}`] as const,
    // MUI uses `dark` for the hover fill, in both themes.
    [`${color}.dark`, `color.${role}-hover`] as const,
    [`${color}.contrastText`, `color.on-${role}`] as const,
    [`${color}.text`, `color.${role}-text`] as const,
    [`${color}.subtle`, `color.${role}-subtle`] as const,
    [`${color}.onSubtle`, `color.on-${role}-subtle`] as const,
  ]),
];

/** `primary.main` -> `--mui-palette-primary-main` */
export const muiVar = (entry: string): string => `--mui-palette-${entry.replaceAll('.', '-')}`;

const GREYS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'];

type Tree = { [key: string]: string | number | Tree };

/** A TypeScript literal, with keys unquoted where they can be and font names in single-quoted strings rather than escaped. */
const literal = (value: unknown, indent: string): string =>
  JSON.stringify(value, null, 2)
    .replace(/^(\s*)"([a-zA-Z_]\w*)":/gm, '$1$2:')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, (string) => {
      const value = JSON.parse(string) as string;
      return value.includes('"') && !/['\\\n\r\u2028\u2029]/.test(value) ? `'${value}'` : string;
    })
    .replaceAll('\n', `\n${indent}`);

function palette(scope: Flat[], dark: boolean): Tree {
  const color = (path: string): ColorValue => resolveToken(path, scope).$value as ColorValue;
  const css = (path: string): string => colorCss(color(path));
  const faded = (path: string, alpha: number): string => colorCss({ ...color(path), alpha });
  const each = (entries: (color: string, role: string) => [string, string][]): Record<string, string> =>
    Object.fromEntries(COLORS.flatMap(([name, role]) => entries(name, role)));

  const out: Tree = {};
  for (const [entry, role] of MUI_COLORS) {
    const [group, key] = entry.split('.') as [string, string?];
    if (key) ((out[group] ??= {}) as Tree)[key] = css(role);
    else out[group] = css(role);
  }
  for (const [name, role] of COLORS) (out[name] as Tree).light = css(`palette.${role}.300`);
  (out.text as Tree).disabled = faded('color.fg', dark ? 0.5 : 0.38);
  return {
    ...out,
    common: { background: css('color.bg'), onBackground: css('color.fg') },
    grey: Object.fromEntries([
      ...GREYS.map((step) => [step, css(`palette.neutral.${step}`)]),
      ...['100', '200', '400', '700'].map((step) => [`A${step}`, css(`palette.neutral.${step}`)]),
    ]),
    action: {
      active: css('color.fg-muted'),
      hover: css('color.surface-muted'),
      selected: faded('color.fg', dark ? 0.16 : 0.08),
      disabled: faded('color.fg', 0.3),
      disabledBackground: faded('color.fg', 0.12),
      focus: faded('color.fg', 0.12),
    },
    Alert: each((name, role) => name === 'primary' || name === 'secondary' ? [] : [
      [`${name}Color`, css(`color.on-${role}-subtle`)],
      [`${name}IconColor`, css(`color.on-${role}-subtle`)],
      [`${name}StandardBg`, css(`color.${role}-subtle`)],
      [`${name}FilledColor`, css(`color.on-${role}`)],
      [`${name}FilledBg`, css(`color.${role}`)],
    ]),
    AppBar: { defaultBg: css('color.surface'), darkBg: css('color.surface'), darkColor: css('color.fg') },
    Avatar: { defaultBg: css('color.fg-muted') },
    Button: { inheritContainedBg: css('color.surface-muted'), inheritContainedHoverBg: css('color.border') },
    Chip: { defaultBorder: css('color.border-strong'), defaultAvatarColor: css('color.bg'), defaultIconColor: css('color.fg-muted') },
    FilledInput: { bg: css('color.surface-muted'), hoverBg: css('color.surface-muted'), disabledBg: faded('color.fg', 0.12) },
    LinearProgress: each((name, role) => [[`${name}Bg`, css(`color.${role}-subtle`)]]),
    Skeleton: { bg: faded('color.fg', 0.12) },
    Slider: each((name, role) => [[`${name}Track`, css(`color.${role}-subtle`)]]),
    SnackbarContent: { bg: css('color.fg'), color: css('color.bg') },
    StepConnector: { border: css('color.border-strong') },
    StepContent: { border: css('color.border-strong') },
    TableCell: { border: css('color.border') },
    Tooltip: { bg: css('color.fg') },
  };
}

/** MUI's text styles -> type step. Buttons take the size of small text. */
const HEADINGS = [['h1', '5xl'], ['h2', '4xl'], ['h3', '3xl'], ['h4', '2xl'], ['h5', 'xl'], ['h6', 'lg']] as const;
const BODY = [
  ['subtitle1', 'base', 'medium'],
  ['subtitle2', 'sm', 'medium'],
  ['body1', 'base', 'regular'],
  ['body2', 'sm', 'regular'],
  ['button', 'sm', 'medium'],
  ['caption', 'xs', 'regular'],
  ['overline', 'xs', 'medium'],
] as const;

/**
 * A MUI theme with Kaava's roles in it, for light and dark.
 *
 * MUI has one `main` per color and uses it both as a fill and as text, which a pale brand color cannot do.
 * The theme keeps the exact color as the fill, adds `text` beside it, and points the components that use
 * `main` as text, a mark or a border at `text` instead.
 */
export function emitMui(system: KaavaSystem, layers: Layers): string {
  const base = [layers.base];
  const css = (path: string): string => cssValue(resolveToken(path, base), css);
  const number = (path: string): number => resolveToken(path, base).$value as number;
  const px = (path: string): number => {
    const { value, unit } = resolveToken(path, base).$value as Dimension;
    return Number((unit === 'px' ? value : value * 16).toFixed(2));
  };
  const ms = (path: string): number => (resolveToken(path, base).$value as Duration).value;
  const text = (step: string, weight: string, family?: string): Tree => ({
    ...(family ? { fontFamily: css(`font.family.${family}`) } : {}),
    fontSize: css(`font.size.${step}`),
    fontWeight: number(`font.weight.${weight}`),
    lineHeight: number(`font.lineHeight.${step}`),
    letterSpacing: css(`font.tracking.${step}`),
  });

  const typography = {
    fontFamily: css('font.family.sans'),
    fontWeightRegular: number('font.weight.regular'),
    fontWeightMedium: number('font.weight.medium'),
    fontWeightBold: number('font.weight.bold'),
    ...Object.fromEntries(HEADINGS.map(([name, step]) => [name, text(step, 'heading', 'display')])),
    ...Object.fromEntries(BODY.map(([name, step, weight]) => [name, { ...text(step, weight), ...(name === 'button' ? { textTransform: 'none' } : {}) }])),
  };

  // Tooltips and menus take the theme's one corner too; a pill there would be wrong.
  const pill = px('radius.control') >= 100;
  const radius = px(pill ? 'radius.lg' : 'radius.control');
  const schemes = [
    ['light', [layers.base, layers.light]],
    ...(layers.dark ? [['dark', [layers.base, layers.dark]] as const] : []),
  ] as const;

  return `// ${HEADER(system.name)}
//
// For MUI (@mui/material 6 or later): <ThemeProvider theme={theme}><CssBaseline />...</ThemeProvider>
//${layers.dark ? `
// Follows the OS theme; switch it with MUI's useColorScheme(). The dark theme applies under .dark.
//` : ''}
// Beside MUI's own palette entries, each color has:
//   text               the color as text or an icon on the page or a card, where main may be too pale
//   subtle, onSubtle   a tinted background and the text on it
// and the palette has background.muted, borderStrong (input borders) and ring (focus).
// In sx: color: 'primary.text', bgcolor: 'background.muted'. Text on a main background is contrastText.
'use client';

import { createTheme, type CSSObject,${layers.dark ? ' type Overlays,' : ''} type Shadows } from '@mui/material/styles';
import type {} from '@mui/material/themeCssVarsAugmentation';

declare module '@mui/material/styles' {
  interface PaletteColor {
    text: string;
    subtle: string;
    onSubtle: string;
  }
  interface SimplePaletteColorOptions {
    text?: string;
    subtle?: string;
    onSubtle?: string;
  }
  interface TypeBackground {
    muted: string;
  }
  interface Palette {
    borderStrong: string;
    ring: string;
  }
  interface PaletteOptions {
    borderStrong?: string;
    ring?: string;
  }
}

const COLORS = [${COLORS.map(([name]) => `'${name}'`).join(', ')}] as const;

/** A style for each value of a component's \`color\` prop, given that color as text. */
const perColor = (style: (text: string) => CSSObject) =>
  COLORS.map((color) => ({ props: { color }, style: style(\`var(--mui-palette-\${color}-text)\`) }));

const tint = (color: (typeof COLORS)[number]) => ({
  backgroundColor: \`var(--mui-palette-\${color}-subtle)\`,
  color: \`var(--mui-palette-\${color}-onSubtle)\`,
});
const selectedItem = {
  '&.Mui-selected, &.Mui-selected:hover, &.Mui-selected.Mui-focusVisible': {
    ...tint('primary'),
    '& .MuiListItemText-secondary, & .MuiListItemIcon-root': { color: 'inherit' },
  },
};

const errorText = 'var(--mui-palette-error-text)';
const primaryText = 'var(--mui-palette-primary-text)';
const secondaryText = 'var(--mui-palette-secondary-text)';
const focusRing = { outline: '2px solid var(--mui-palette-ring)', outlineOffset: 2 };
/** For items that fill a list or a card, where a ring outside would be cut off. */
const focusRingInside = { root: { '&.Mui-focusVisible': { outlineOffset: -2 } } };

export const theme = createTheme({
  cssVariables: ${layers.dark ? "{ colorSchemeSelector: 'class' }" : 'true'},
  colorSchemes: {
${schemes
  .map(([name, scope]) => `    ${name}: {
      palette: ${literal(palette([...scope], name === 'dark'), '      ')},
      opacity: { inputPlaceholder: 1, inputUnderline: 0.6, switchTrack: 0.6 },${name === 'dark' ? `
      // MUI lightens raised surfaces in the dark theme. Kaava's surface is checked as it is.
      overlays: Array(25).fill('none') as Overlays,` : ''}
    },`)
  .join('\n')}
  },
  typography: ${literal(typography, '  ')},
  shape: { borderRadius: ${radius} },
  // By elevation: cards, then menus and bars, then dialogs.
  shadows: [
    'none',
    ...Array(3).fill(${JSON.stringify(css('shadow.sm'))}),
    ...Array(5).fill(${JSON.stringify(css('shadow.md'))}),
    ...Array(16).fill(${JSON.stringify(css('shadow.lg'))}),
  ] as Shadows,
  transitions: {
    duration: ${literal(
      {
        shortest: ms('duration.fast'),
        shorter: ms('duration.fast'),
        short: ms('duration.base'),
        standard: ms('duration.base'),
        complex: ms('duration.slow'),
        enteringScreen: ms('duration.base'),
        leavingScreen: ms('duration.fast'),
      },
      '    ',
    )},
    easing: ${literal(
      { easeInOut: css('ease.standard'), easeOut: css('ease.out'), easeIn: css('ease.in'), sharp: css('ease.standard') },
      '    ',
    )},
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        'code, kbd, samp, pre': { fontFamily: ${literal(css('font.family.mono'), '')} },
        '@media (prefers-reduced-motion: reduce)': {
          '*, *::before, *::after': { transitionDuration: '0.01ms !important' },
        },
      },
    },

    // Shape and size
    MuiPaper: { styleOverrides: { rounded: { borderRadius: ${px('radius.surface')} } } },
    MuiCardContent: { styleOverrides: { root: { padding: ${px('space.inset')}, '&:last-child': { paddingBottom: ${px('space.inset')} } } } },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {${pill ? `
          borderRadius: ${px('radius.control')},` : ''}
          variants: [
            { props: { size: 'small' }, style: { minHeight: ${px('size.control.sm')} } },
            { props: { size: 'medium' }, style: { minHeight: ${px('size.control.md')} } },
            { props: { size: 'large' }, style: { minHeight: ${px('size.control.lg')} } },
            ...perColor((text) => ({
              '--variant-textColor': text,
              '--variant-outlinedColor': text,
              '--variant-outlinedBorder': text,
              '&:hover': { '--variant-outlinedBorder': text },
            })),
          ],
        },
      },
    },
    MuiFab: {
      styleOverrides: {
        root: {
          variants: [
            {
              props: { color: 'default' },
              style: {
                color: 'var(--mui-palette-text-primary)',
                backgroundColor: 'var(--mui-palette-background-muted)',
                '&:hover': { backgroundColor: 'var(--mui-palette-divider)' },
              },
            },
          ],
        },
      },
    },

    // Focus
    MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': focusRing } } },
    MuiAccordionSummary: { styleOverrides: focusRingInside },
    MuiCardActionArea: { styleOverrides: focusRingInside },

    // Selected items: MUI's see-through tint of main leaves muted or colored text on it too faint
    MuiMenuItem: { styleOverrides: { root: { ...focusRingInside.root, ...selectedItem } } },
    MuiListItemButton: { styleOverrides: { root: { ...focusRingInside.root, ...selectedItem } } },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          variants: COLORS.map((color) => ({ props: { color }, style: { '&.Mui-selected:not(.Mui-disabled), &.Mui-selected:not(.Mui-disabled):hover': tint(color) } })),
        },
      },
    },
    MuiPaginationItem: {
      styleOverrides: {
        root: {
          '&.MuiPaginationItem-outlined.MuiPaginationItem-colorPrimary.Mui-selected:not(.Mui-disabled)': { ...tint('primary'), borderColor: primaryText },
          '&.MuiPaginationItem-outlined.MuiPaginationItem-colorSecondary.Mui-selected:not(.Mui-disabled)': { ...tint('secondary'), borderColor: secondaryText },
        },
      },
    },

    // Colors used as text, a mark or a border
    MuiTypography: { styleOverrides: { root: { variants: perColor((text) => ({ color: text })) } } },
    MuiLink: {
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': focusRing,
          variants: perColor((text) => ({ color: text, '--Link-underlineColor': text })),
        },
      },
    },
    MuiSvgIcon: { styleOverrides: { root: { variants: perColor((text) => ({ color: text })) } } },
    MuiIcon: { styleOverrides: { root: { variants: perColor((text) => ({ color: text })) } } },
    MuiIconButton: { styleOverrides: { root: { variants: perColor((text) => ({ '&:not(.Mui-disabled)': { color: text } })) } } },
    MuiCheckbox: {
      styleOverrides: {
        root: { variants: perColor((text) => ({ '&.Mui-checked:not(.Mui-disabled), &.MuiCheckbox-indeterminate:not(.Mui-disabled)': { color: text } })) },
      },
    },
    MuiRadio: { styleOverrides: { root: { variants: perColor((text) => ({ '&.Mui-checked:not(.Mui-disabled)': { color: text } })) } } },
    MuiSwitch: {
      styleOverrides: {
        switchBase: {
          variants: perColor((text) => ({
            '&.Mui-checked:not(.Mui-disabled)': { color: text },
            '&.Mui-checked + .MuiSwitch-track': { backgroundColor: text },
          })),
        },
      },
    },
    MuiSlider: { styleOverrides: { root: { variants: perColor((text) => ({ '&:not(.Mui-disabled)': { color: text } })) }, thumb: { '&.Mui-focusVisible': focusRing } } },
    MuiCircularProgress: { styleOverrides: { root: { variants: perColor((text) => ({ color: text })) } } },
    MuiLinearProgress: { styleOverrides: { bar: { variants: perColor((text) => ({ backgroundColor: text })) } } },
    MuiChip: {
      styleOverrides: {
        root: {
          variants: perColor((text) => ({
            '&.MuiChip-outlined': { color: text, borderColor: text },
            '& .MuiChip-deleteIcon': { color: 'inherit' },
          })),
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          '&.Mui-focusVisible': { outlineOffset: -2 },
          '&.MuiTab-textColorPrimary.Mui-selected': { color: primaryText },
          '&.MuiTab-textColorSecondary.Mui-selected': { color: secondaryText },
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        indicator: {
          variants: [
            { props: { indicatorColor: 'primary' }, style: { backgroundColor: primaryText } },
            { props: { indicatorColor: 'secondary' }, style: { backgroundColor: secondaryText } },
          ],
        },
      },
    },
    MuiBottomNavigationAction: { styleOverrides: { root: { '&.Mui-selected': { color: primaryText } } } },
    MuiListSubheader: { styleOverrides: { colorPrimary: { color: primaryText } } },
    MuiTooltip: { styleOverrides: { tooltip: { color: 'var(--mui-palette-background-default)' } } },

    // Fields
    MuiInputBase: { styleOverrides: { input: { '&::placeholder': { color: 'var(--mui-palette-text-secondary)' } } } },
    MuiOutlinedInput: {
      styleOverrides: {
        notchedOutline: { borderColor: 'var(--mui-palette-borderStrong)' },
        root: {
          '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: errorText },
          variants: [${pill ? `
            { props: { multiline: false }, style: { borderRadius: ${px('radius.control')} } },` : ''}
            ...perColor((text) => ({ '&.Mui-focused:not(.Mui-error) .MuiOutlinedInput-notchedOutline': { borderColor: text } })),
          ],
        },
      },
    },
    MuiInput: { styleOverrides: { root: { '&.Mui-error::before, &.Mui-error::after': { borderBottomColor: errorText }, variants: perColor((text) => ({ '&::after': { borderBottomColor: text } })) } } },
    MuiFilledInput: { styleOverrides: { root: { '&.Mui-error::before, &.Mui-error::after': { borderBottomColor: errorText }, variants: perColor((text) => ({ '&::after': { borderBottomColor: text } })) } } },
    MuiFormLabel: {
      styleOverrides: {
        root: { '&.Mui-error': { color: errorText }, variants: perColor((text) => ({ '&.Mui-focused:not(.Mui-error)': { color: text } })) },
        asterisk: { '&.Mui-error': { color: errorText } },
      },
    },
    MuiFormHelperText: { styleOverrides: { root: { '&.Mui-error': { color: errorText } } } },
    MuiFormControlLabel: { styleOverrides: { asterisk: { '&.Mui-error': { color: errorText } } } },
    MuiStepIcon: {
      styleOverrides: {
        root: { '&.Mui-active, &.Mui-completed': { color: primaryText }, '&.Mui-error': { color: errorText } },
        text: { fill: 'var(--mui-palette-background-paper)' },
      },
    },
    MuiStepLabel: { styleOverrides: { label: { '&.Mui-error': { color: errorText } } } },
  },
});

export default theme;
`;
}
