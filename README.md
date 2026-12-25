<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/kaava-wordmark-dark.svg">
    <img src="docs/kaava-wordmark-light.svg" alt="Kaava" height="40">
  </picture>
</p>

# Kaava

[![npm](https://img.shields.io/npm/v/kaava-mcp)](https://www.npmjs.com/package/kaava-mcp)
[![CI](https://github.com/randomikko/kaava-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/randomikko/kaava-mcp/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/randomikko/kaava-mcp)](LICENSE)

**An MCP server that gives your coding agent a real design system.**

Agents are good at taste and bad at color math. Left alone they invent a new shade of blue in every file, pick greys that fail contrast, and drift between turns. Kaava (Finnish for *formula*) splits the work:

- **The agent supplies the brief**: a brand color and a style.
- **A style supplies the character**: ramp shape, typography, spacing rhythm, corners, elevation and motion, authored by a person and stored as a file.
- **Kaava supplies the formula**: OKLCH color ramps, light and dark semantic roles that are contrast-checked, a modular type scale, spacing, radii, shadows and motion. Deterministic: the same brief always produces the same system.

The result is one `kaava.json` in your repo, emitted as CSS variables, a Tailwind v4 theme, a shadcn/ui theme, a MUI theme, SCSS, TypeScript, W3C design tokens, and a `DESIGN.md` that tells the next agent session how to use it.

**Works with:** [Tailwind CSS v4](https://tailwindcss.com/docs/theme) · [shadcn/ui](https://ui.shadcn.com/docs/theming) · [MUI](https://mui.com/material-ui/customization/theming/) · [CSS custom properties](https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties) · [Sass](https://sass-lang.com) · [TypeScript](https://www.typescriptlang.org) · [W3C design tokens](https://www.designtokens.org/) (Figma plugins, [Style Dictionary](https://styledictionary.com)) · [DESIGN.md](https://github.com/google-labs-code/design.md). Details in [Output formats](#output-formats).

No API keys, no network calls, no LLM inside the server.

| [Ahtaaja](https://randomikko.github.io/kaava-mcp/ahtaaja/kaava/preview.html#light): `#4f46e5`, friendly | [Hinaaja](https://randomikko.github.io/kaava-mcp/hinaaja/kaava/preview.html#dark): `#ffd400`, playful, dark |
|---|---|
| [![Preview of the Ahtaaja example system in light mode](docs/preview-light.png)](https://randomikko.github.io/kaava-mcp/ahtaaja/kaava/preview.html#light) | [![Preview of the Hinaaja example system in dark mode](docs/preview-dark.png)](https://randomikko.github.io/kaava-mcp/hinaaja/kaava/preview.html#dark) |

Both pages are `preview.html` as emitted by Kaava from a two-field brief: a brand color and a style. **[Open the live examples](https://randomikko.github.io/kaava-mcp/)**, or browse every generated file in [`examples/`](examples). The example names are Finnish too: *ahtaaja* is a stevedore, *hinaaja* a tugboat.

## Install

Claude Code:

```sh
claude mcp add kaava -- npx -y kaava-mcp
```

Cursor, VS Code, Claude Desktop and other MCP clients:

```json
{
  "mcpServers": {
    "kaava": { "command": "npx", "args": ["-y", "kaava-mcp"] }
  }
}
```

Requires Node 20 or newer.

## Use

Ask your agent:

> Set up a design system for this app with Kaava. Brand color is #4f46e5, friendly feel.

or run the built-in `new-design-system` prompt, which has the agent inspect the project, ask what it cannot infer, generate the system and wire it in.

What happens:

1. `kaava_create_system` writes `kaava.json` and reports contrast.
2. `kaava_emit` writes the outputs for your stack into `kaava/` (or a directory you choose).
3. The agent reads `DESIGN.md` and builds UI from tokens instead of hard-coded values.
4. Later, "make the corners rounder" or "the dark primary is too dull" becomes a `kaava_update_system` call, and every emitted file is regenerated.

### Already have a theme?

> Import the theme in src/index.css into Kaava.

`kaava_import_system`, or `npx kaava-mcp import src/index.css`, reads the CSS variables or design token files you have and keeps them: colors, color scales, fonts, type sizes and corners. See [Importing an existing theme](#importing-an-existing-theme).

## Command line

The same tools work without an MCP client. Run a command in the project directory:

```sh
npx kaava-mcp init --brand "#4f46e5" --style friendly
```

That writes `kaava.json` plus `tokens.css`, `DESIGN.md` and `preview.html` into `kaava/`.

| Command | What it does |
|---|---|
| `init --brand <color> [brief options]` | Create the system and write the outputs. `--targets tailwind,design-md` and `--out src/styles` choose what goes where. |
| `import <file>... [--fix-contrast] [--write]` | Turn [the theme you have](#importing-an-existing-theme) into a system. Only reports until you add `--write`. |
| `update [brief options] [--set <token>=<value>] [--unset <token>]` | Change the brief or override single tokens. Regenerates the outputs. |
| `emit <target>...` | Write more outputs: `css`, `tailwind`, `shadcn`, `mui`, `scss`, `ts`, `dtcg`, `design-md`, `preview`. |
| `tokens [<path>]` | List token groups, or the tokens under a path such as `color` or `font.size`. |
| `audit` | Accessibility audit. Exits 1 when something fails, so it can gate CI. |
| `contrast <foreground> <background>` | Check two colors or tokens. Exits 1 when the pair fails. |
| `scan [<path>...] [--exclude <path>] [--limit <n>]` | Find [hard-coded values](#scanning-for-hard-coded-values) in the code. Exits 1 when there are any. |
| `styles` | List the available styles. |

Each field of [the brief](#the-brief) has an option: `--style`, `--accent`, `--density`, `--radius`, `--type-scale`, `--neutral-tint`, `--shadows`, `--font-sans`, `--font-mono`, `--font-display`, `--no-dark`. `--project <dir>` works on another directory and `--dry-run` shows what would be written. `npx kaava-mcp --help` lists everything.

Without a command, `kaava-mcp` runs as the MCP server.

## Tools

| Tool | What it does |
|---|---|
| `kaava_create_system` | Brief → full design system saved to `kaava.json`. Only `brandColor` is required. |
| `kaava_import_system` | Existing CSS variables or token files → design system. Reports what it keeps, what it cannot place and which colors fail contrast; saves only when told to. |
| `kaava_update_system` | Patch the brief, or override single tokens. Regenerates emitted files. |
| `kaava_get_tokens` | Look up tokens by path (`color`, `font.size`, `palette.primary`, …). |
| `kaava_emit` | Write `css`, `tailwind`, `shadcn`, `mui`, `scss`, `ts`, `dtcg`, `design-md`, `preview` outputs. |
| `kaava_audit` | Accessibility audit against WCAG 2.2 AA: every promised color pairing (with APCA values), fill boundaries, status colors under color-vision deficiencies, target sizes. |
| `kaava_check_contrast` | Check any two colors or tokens against WCAG 2.2; when the pair fails, get the nearest passing color and the system text colors that do pass. |
| `kaava_scan` | Find hard-coded colors, font sizes, spacing, radii and shadows in the project's code, each with the token to use instead. Changes nothing. |

Resources: `kaava://system` (the current `kaava.json`) and `kaava://styles` (every style, its author and each decision it makes).

### The brief

| Field | Values | Default |
|---|---|---|
| `brandColor` | any CSS color | required |
| `accent` | any CSS color | derived from the brand hue |
| `style` | `minimal`, `friendly`, `corporate`, `playful`, `editorial`, `technical` | `default` |
| `density` | `compact`, `comfortable`, `spacious` | from style |
| `radius` | `none`, `sm`, `md`, `lg`, `full` | from style |
| `typeScale` | 1.067 – 1.5 | from style |
| `neutralTint` | 0 – 1, how much brand hue the greys carry | from style |
| `shadows` | `none`, `soft`, `crisp` | from style |
| `fonts` | `{ sans, mono, display }` | from style |
| `darkMode` | boolean | `true` |

Explicit fields win over the style: each one swaps a single aspect of it for a generic version, so leave them out to keep the style as designed.

### Styles

A style is one JSON file in [`styles/`](styles) holding every decision that gives a system its character, independent of brand color: the lightness and chroma curve of the color ramps, which steps are page and surface, status hues, type families and web fonts, each type size with its line height and letter-spacing, control heights and spacing rhythm per density, the radius scale, border width, shadow layers, durations and easings. Each file names its author.

Styles are designed in the workbench, a local page with a control for every value and a live preview rendered by the real engine:

```sh
npm run workbench   # http://127.0.0.1:4174
```

It shows the style against several brand colors at once, with a contrast verdict for each, because a style has to hold for any color a brief brings. The family fields autocomplete every Google Fonts family, and a searchable list shows each one in its own typeface; choosing one adds its stylesheet to the style. Saving writes `styles/<id>.json`; the test suite then checks the new style against WCAG 2.2 AA across 102 brand colors.

The built-in styles are generic starting points. Duplicate one and make it yours.

### Overrides

When a derived value is not what you want, override the token rather than editing files:

```json
{
  "overrides": {
    "radius.control": "{radius.full}",
    "font.size.base": "1.0625rem",
    "dark:color.primary": "#8b9cff"
  }
}
```

Keys are token paths; prefix semantic colors with `light:` or `dark:` to target one theme. Values are CSS values or `{references}` to other tokens. Overrides survive brief changes, and `kaava_audit` tells you if one broke contrast.

### Importing an existing theme

```sh
npx kaava-mcp import src/index.css           # report only
npx kaava-mcp import src/index.css --write   # save kaava.json
npx kaava-mcp import tokens/                 # token files work too
```

From stylesheets it reads custom properties set for the whole page: shadcn/ui themes, Tailwind v4 `@theme`, daisyUI themes, and your own variables on `:root`, with a dark theme under `.dark`, `[data-theme="dark"]` or `prefers-color-scheme`. `var()` chains and simple `calc()` are worked out.

From JSON it reads [DTCG](https://www.designtokens.org/tr/2025.10/format/) tokens, including aliases, `$extends` and Figma's exports, and the older `value` files of Tokens Studio and Style Dictionary. Light and dark can be:

- files, such as `light.json` and `dark.json`, or `tokens.json` with `tokens.dark.json` on top
- groups or Tokens Studio sets named `light` and `dark`
- a [resolver](https://www.designtokens.org/tr/2025.10/resolver/) file: name only that one, and the files it refers to are read too

```
Carried over (5), light | dark:
  --background        ->  color.bg  #faf9f5 | #262624
  --primary           ->  color.primary  #c96442 | #d97757
  --muted-foreground  ->  color.fg-muted  #83827d | #b7b5a9
  ...
The theme's own colors fail WCAG 2.2 AA in 1 place, kept as they are:
- [light] fg-muted (#83827d) on bg, surface: 3.65:1 at worst, needs 4.5:1. Passes with fg-muted #6a6964.
```

- **Your values are kept exactly**, as [overrides](#overrides) on a brief with your brand color. Colors that fail contrast are reported; `--fix-contrast` moves them just far enough to pass. White text on a button stays white, and the button gets deeper.
- **Roles your theme lacks are chosen to fit it**, such as a hover state or a border for inputs, and never add a contrast failure of their own unless your fill and its hover are too far apart for any text to work on both.
- **Names are not guessed at.** A variable is placed when every word of its name is understood and its value fits (`--muted` can be text or a fill). The rest are listed with the reason.

Not imported: shadows, spacing scales, text styles (their fonts are used if the tokens name none), chart and sidebar colors, a second accent, `color-mix()`, variables on components, and Tailwind v3's JavaScript config. Type sizes, spacing and shadows the theme does not define come from the default style, or the one you name with `--style`.

After an import, emit a target for your stack. The shadcn output uses the names you already have. The others use Kaava's, so keep the old files until your code has moved over. `dtcg` writes token files again.

### Scanning for hard-coded values

`kaava_scan`, or `npx kaava-mcp scan`, reads the project's code and lists the values that bypass the system:

```
src/components/Card.tsx
  12:21  bg-[#4f46e5]  ->  bg-primary
  12:34  p-[13px]  ->  p-3  (close, 12px)
  18:40  text-gray-500  ->  text-fg-muted  (nearest; not the same)
```

It reads stylesheets (CSS, SCSS, Less), HTML, Vue, Svelte, Astro and JS/TS: declarations, inline styles, CSS-in-JS templates, color literals, Tailwind arbitrary values and Tailwind's default palette classes. Suggestions use the names your emitted files define: `var(--color-primary)`, `bg-primary`, or shadcn's `--primary`. A variable of your own that overrides a generated one is reported too.

Dependencies, build output, tests, git-ignored files and files Kaava generated are skipped. Leave out more with `--exclude src/components/ui`, mark one deliberate exception with a `kaava-ignore` comment on its line or the line above, or a whole file with `kaava-ignore-file`.

It matches patterns rather than running your code, so it misses values that are computed or passed around, lengths kept in variables, and anything inside `calc()`. Widths, heights and breakpoints are not checked: no token covers them.

## What you get

**Color.** Seven 11-step ramps (neutral, primary, accent, success, warning, danger, info) with identical lightness per step, plus semantic roles for light and dark: `bg`, `surface`, `surface-muted`, `fg`, `fg-muted`, `border`, `border-strong`, `ring`, and for each of primary / accent / status: the fill, its hover, `on-*` text, a `*-subtle` tint, `on-*-subtle` text and `*-text` for colored text on surfaces. Your exact brand color is the primary fill. Text roles are chosen by searching the ramp for the first step that reaches 4.5:1 on every surface it is promised for, so the pairings hold for any brand color.

**Type.** Nine sizes on a modular scale with matched line heights, four weights, sans / mono / display families.

**Space and shape.** A 4px spacing scale, semantic spacing (`gap`, `inset`, `section`, `control`), control heights, a radius scale with `control` and `surface` aliases, three shadow levels, durations and easings.

**Accessibility.** Every promised text and UI pairing meets WCAG 2.2 AA for any brand color, and the test suite sweeps 102 brand colors across all styles to keep it that way. `kaava_audit` also reports what tokens alone cannot guarantee: fills too faint to mark a button's edge, status colors that look alike with protanopia, deuteranopia or tritanopia, and controls under 24px. `kaava_check_contrast` covers any pairing you add yourself. The emitted stylesheets honor `prefers-reduced-motion`. Kaava audits the tokens, not rendered pages: run a tool such as axe on the built UI for markup, labels and focus order.

### Output formats

| Target | File | Use it when |
|---|---|---|
| `css` | `tokens.css` | You use any framework, or none. Custom properties on `:root`; dark mode follows the OS, or force it with `data-theme="dark"` / `.dark`. |
| `tailwind` | `tailwind.css` | You use [Tailwind v4](https://tailwindcss.com/docs/theme). `@theme` variables in Tailwind's namespaces, so you get `bg-surface`, `text-fg-muted`, `rounded-control`, `p-inset`. |
| `shadcn` | `shadcn.css` | You use [shadcn/ui](https://ui.shadcn.com/docs/theming). The `:root`, `.dark` and `@theme inline` blocks its components read (`--background`, `--primary`, `--ring`, `--radius`, charts, sidebar), in OKLCH. Run `npx shadcn@latest init`, then delete those blocks and the `@custom-variant dark` line from your main stylesheet and `@import` this file after the other imports (a light-only system keeps that line). |
| `mui` | `mui.ts` | You use [MUI](https://mui.com/material-ui/customization/theming/) (`@mui/material` 6 or later). A `createTheme` theme with light and dark color schemes, type, corners, shadows and motion: pass it to `<ThemeProvider theme={theme}>` and render `<CssBaseline />`. Each color also has `text`, `subtle` and `onSubtle`, for `sx={{ color: 'primary.text' }}`. |
| `scss` | `_tokens.scss` | You use [Sass](https://sass-lang.com). Sass variables plus the custom properties. |
| `ts` | `tokens.ts` | You style from [TypeScript](https://www.typescriptlang.org): typed objects of resolved values for React, Vue, Svelte, React Native, charts. |
| `dtcg` | `tokens.json`, `tokens.dark.json` | You feed design tools or a pipeline: the [W3C Design Tokens](https://www.designtokens.org/) format, read by Figma plugins and [Style Dictionary](https://styledictionary.com). |
| `design-md` | `DESIGN.md` | You want your agent to follow the system: tokens as YAML front matter, usage rules and the full role table, in the [DESIGN.md format](https://github.com/google-labs-code/design.md). Check it with `npx @google/design.md lint kaava/DESIGN.md`. |
| `preview` | `preview.html` | You want to see it: a self-contained page showing the system in use, with every role, ramp and scale. Open it in a browser; add `#dark` or `#light` to force a theme. |

Kaava emits the files and variables each system reads. It does not install or configure those systems for you.

The shadcn output is checked against a fresh `shadcn init` (CLI 4.24, Vite, Radix, Nova preset). Three contrast gaps come from the components rather than the theme: `variant="link"` buttons use the brand color as text, which a pale brand color cannot carry; inactive tabs use the text color at 60% opacity in light mode; and destructive buttons fall below 4.5:1 while hovered in dark mode.

MUI uses one `main` per color both as a fill and as text, which a pale brand color cannot do. The MUI output keeps your exact color for fills and gives links, tabs, icons, checkboxes and text buttons the `text` shade instead. It is checked by rendering about 30 component types with MUI 6.5, 7.3 and 9.6 in Chromium, at rest and with buttons, links and rows hovered: text reaches 4.5:1, icons and field borders 3:1. MUI X components are not covered.

## Notes

- Kaava writes only inside the project root: the workspace root your MCP client exposes, or the directory the server starts in. Every writing tool accepts `dryRun`, except `kaava_import_system`, which only reports unless you pass `write: true`.
- `kaava.json` and the emitted files are generated. Change them through the tools; hand edits are overwritten on the next update.
- `kaava_create_system` refuses to replace an existing system unless you pass `overwrite: true`.
- `kaava_emit` never replaces a file it did not generate (your own `tokens.css`, say) unless you pass `overwrite: true`, and it does not follow symlinks out of the project.

A component library is not planned: Kaava themes the one you use.

## Programmatic use

```ts
import { buildSystem, renderTargets } from 'kaava-mcp';

const system = buildSystem({ brandColor: '#4f46e5', style: 'friendly' });
const files = renderTargets(system, ['css', 'design-md']);
```

## Development

```sh
npm install
npm test          # engine, emitters, and an in-memory MCP client end to end
npm run build
npm run inspect   # open the MCP Inspector against the built server
npm run workbench # design styles with a live preview
npm run examples  # regenerate examples/ after a change to generated output
```

## License

MIT © Mikko Grönlund
