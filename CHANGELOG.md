# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.6.0](https://github.com/randomikko/kaava-mcp/compare/v0.5.0...v0.6.0) (2026-12-25)


### Features

* emit an MUI theme ([dd19fb4](https://github.com/randomikko/kaava-mcp/commit/dd19fb4b42ca9e95ee0f41116cda444c2b8be2a7))
* emit an MUI theme ([5d4e31b](https://github.com/randomikko/kaava-mcp/commit/5d4e31b14d3896651f4cffec8ebe791e2bae5ec6))

## [0.5.0](https://github.com/randomikko/kaava-mcp/compare/v0.4.0...v0.5.0) (2026-12-25)


### Features

* import design token files ([586546c](https://github.com/randomikko/kaava-mcp/commit/586546c784d95b9e2d52b506d1c0e526640ea81f))
* import design token files ([65593a9](https://github.com/randomikko/kaava-mcp/commit/65593a9398275c5cfcdadffc9abb016d30f8622b))


### Bug Fixes

* get past a corner or type size without a unit when importing ([1afc86d](https://github.com/randomikko/kaava-mcp/commit/1afc86d75e6a5f752c55d1da7d7aa0d1fdecf6dc))

## [0.4.0](https://github.com/randomikko/kaava-mcp/compare/v0.3.0...v0.4.0) (2026-12-24)


### Features

* import an existing theme from CSS variables ([c994f25](https://github.com/randomikko/kaava-mcp/commit/c994f25a0626209678d49195d69a753b8c29ef96))
* import an existing theme from CSS variables ([a8a5688](https://github.com/randomikko/kaava-mcp/commit/a8a56884755be74726a007a94baacbbbc3cb9bd0))


### Bug Fixes

* describe corners and type from the tokens, so overrides count ([6f4af1c](https://github.com/randomikko/kaava-mcp/commit/6f4af1cba536f2c28a559c091501928e1f917e72))
* keep a danger color that was set by hand in the shadcn output ([9b2f604](https://github.com/randomikko/kaava-mcp/commit/9b2f60413aa6d49de8b7f2fd276174f6681c9d1d))
* keep hex colors exact and get past invalid color functions ([f190c89](https://github.com/randomikko/kaava-mcp/commit/f190c8964dfab45fafc6535a04f506e0c5f14437))

## [0.3.0](https://github.com/randomikko/kaava-mcp/compare/v0.2.2...v0.3.0) (2026-12-23)


### Features

* scan code for hard-coded values ([111992c](https://github.com/randomikko/kaava-mcp/commit/111992cb740622779c632601998a37fac4f77c8e))

## [0.2.2](https://github.com/randomikko/kaava-mcp/compare/v0.2.1...v0.2.2) (2026-12-23)


### Upgrade note

* Projects that use `shadcn.css` will look slightly different after the next emit or update: menu and select hovers are a quiet grey instead of the brand accent, destructive colors shift for contrast, and larger corners scale from `--radius`. To keep the app in sync with later updates, delete shadcn's own theme blocks and `@import` the file, as its header describes.

### Bug Fixes

* DESIGN.md puts Motion before Components, as the format now requires ([d96479c](https://github.com/randomikko/kaava-mcp/commit/d96479c4da8dbfc583f5003d3ac437e59cacc82e))
* make the shadcn output work in a real app ([87916ee](https://github.com/randomikko/kaava-mcp/commit/87916ee372c27c66912cbe5383efab91ee02644f))
* palette labels in preview.html are readable on every swatch ([3df43ba](https://github.com/randomikko/kaava-mcp/commit/3df43ba42d53f7681ebeedcd88f3ed909f043352))
* shadcn.css works in a fresh shadcn/ui app ([28558de](https://github.com/randomikko/kaava-mcp/commit/28558de450b1ab7c41c685bc79193f0c6c398e9e))

## [0.2.1](https://github.com/randomikko/kaava-mcp/compare/v0.2.0...v0.2.1) (2026-11-17)


### Miscellaneous Chores

* release 0.2.1 ([f336af2](https://github.com/randomikko/kaava-mcp/commit/f336af2794d32d245beec173bbce621b8681557f))

## [0.2.0](https://github.com/randomikko/kaava-mcp/compare/v0.1.0...v0.2.0) (2026-11-16)

### Features

* Command line: `kaava-mcp init`, `update`, `emit`, `tokens`, `audit`, `contrast` and `styles` run the tools without an MCP client. `audit` and `contrast` exit 1 on a failure, for use in CI. Without a command, `kaava-mcp` still runs as the MCP server. ([3b0ee19](https://github.com/randomikko/kaava-mcp/commit/3b0ee19f6af4fcf006d965bdd54dcdd6167acc83))
* `shadcn` emit target: `shadcn.css` with the theme variables shadcn/ui components read (`:root`, `.dark`, `@theme inline`), filled from Kaava's contrast-checked roles in OKLCH. Every foreground and background pair is tested against WCAG AA in light and dark for all styles. ([a0ff827](https://github.com/randomikko/kaava-mcp/commit/a0ff8277984cb75bb114af0bfb0c3155402650e4))

## [0.1.0] - 2026-11-16

First release: generate a design system from a brief and emit it for any stack.

### Added

- `kaava_create_system`: brief (brand color, style, density, radius, type scale, fonts) to a full token set saved as `kaava.json`.
- `kaava_update_system`: patch the brief or override single tokens; previously emitted files are regenerated.
- `kaava_get_tokens`: look up tokens by path.
- `kaava_emit`: CSS custom properties, Tailwind v4 theme, SCSS, TypeScript, W3C design tokens (DTCG), `DESIGN.md`, and a self-contained `preview.html`.
- `DESIGN.md` follows the open [DESIGN.md format](https://github.com/google-labs-code/design.md): light-theme tokens and the contrast-checked pairings as YAML front matter, prose in the format's section order. The test suite runs the format's linter on every built-in style and expects no errors or warnings.
- File safety: writes stay inside the project root (symlinks included), files Kaava did not generate are never replaced without `overwrite`, and writes are atomic.
- `kaava_audit`: accessibility audit against WCAG 2.2 AA in light and dark. Checks every promised color pairing (with APCA values), whether solid fills have a visible boundary, whether status colors stay distinguishable with protanopia, deuteranopia and tritanopia, and control target sizes.
- `kaava_check_contrast`: check any two colors or tokens; a failing pair comes back with the nearest passing color of the same hue and the system text colors that pass.
- Emitted stylesheets set the duration tokens to 0ms under `prefers-reduced-motion: reduce`.
- Styles: each built-in style is a JSON file that holds every character decision (ramp curves, surfaces, typography with web fonts, letter-spacing, spacing rhythm, radii, border width, shadows, motion) and names its author. Six ship as starting points: minimal, friendly, corporate, playful, editorial, technical.
- `kaava://system` and `kaava://styles` resources, and the `new-design-system` prompt.
- Programmatic API (`buildSystem`, `renderTargets`, `auditContrast`, `auditAccessibility`, `checkContrast`).
