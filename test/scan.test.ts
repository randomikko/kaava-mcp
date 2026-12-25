import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderTargets } from '../src/emit/index.js';
import { buildSystem } from '../src/engine/resolve.js';
import { createScanner, isScannable, scanReport } from '../src/scan.js';
import { EMIT_TARGETS, type EmitTarget } from '../src/schema.js';
import { readSources } from '../src/sources.js';

const scannerFor = (targets: EmitTarget[]) => createScanner(buildSystem({ brandColor: '#4f46e5', style: 'friendly' }, {}, { outDir: 'kaava', targets }));

/** `found -> suggestion` for each finding. */
const scan = (file: string, text: string, targets: EmitTarget[] = ['css', 'tailwind']) =>
  scannerFor(targets).scan(file, text).map((f) => `${f.found} -> ${f.redefines ? `remove ${f.redefines}` : (f.suggestion ?? 'none')}`);

describe('scan: stylesheets', () => {
  it('gets past a value that is no color', () => {
    expect(scan('a.css', '.a { color: rgb(1px 2px 3px); background: #4f46e5 }')).toEqual(['#4f46e5 -> var(--color-primary)']);
  });

  it('finds each kind of value and names the token by the property it is used for', () => {
    expect(scan('a.css', '.a { color: #28292d; background: #4f46e5; border: 1px solid #d6d7dc; padding: 16px 0.5rem; font-size: 0.8rem; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,.1) }')).toEqual([
      '#28292d -> var(--color-fg)',
      '#4f46e5 -> var(--color-primary)',
      '#d6d7dc -> var(--color-border)',
      '16px -> var(--space-4)',
      '0.5rem -> var(--space-2)',
      '0.8rem -> var(--font-size-sm)',
      '12px -> var(--radius-md)',
      '0 4px 12px rgba(0,0,0,.1) -> var(--shadow-md)',
    ]);
  });

  it('reads any color syntax, names included, and keeps opacity', () => {
    expect(scan('a.css', '.a { background: rgb(79 70 229 / 50%); color: white }')).toEqual([
      'rgb(79 70 229 / 50%) -> color-mix(in oklab, var(--color-primary) 50%, transparent)',
      'white -> var(--color-on-primary)',
    ]);
  });

  it('keeps the sign of a negative margin', () => {
    expect(scan('a.css', '.a { margin: -8px auto 0 }')).toEqual(['-8px -> calc(var(--space-2) * -1)']);
  });

  it.each([
    ['tokens, fallbacks included', '.a { color: var(--color-fg, #111); padding: var(--space-4) }'],
    ['comments', '/* color: #fff */ .a { /* padding: 13px; */ }'],
    ['urls and strings', '.a { background: url("x.svg#fff000"); content: "#fff000" }'],
    ['id selectors and pseudo-classes', '#fade a:hover, #add:focus { display: block }'],
    ['layout sizes, media queries and calc', '@media (min-width: 640px) { .a { width: 300px; top: 13px; padding: calc(100% - 13px) } }'],
    ['hairlines, zero and percentages', '.a { gap: 1px; padding: 0; border-radius: 50%; margin: 0px }'],
    ['rings, insets and scrims', '.a { box-shadow: 0 0 0 2px var(--color-ring); background: rgba(0, 0, 0, 0.5); color: transparent }'],
    ['masks and motion', '.a { mask-image: linear-gradient(#000, transparent); transition: color 200ms }'],
    ['other words that are not colors', '.a { background: no-repeat center; border: solid; color: inherit }'],
  ])('leaves %s alone', (_, css) => {
    expect(scan('a.css', css)).toEqual([]);
  });

  it('SCSS: reads nesting and variables, and skips line comments', () => {
    expect(scan('a.scss', '$brand: #4f46e5; // #ff0000\n.a { &:hover { color: #28292d; } }')).toEqual(['#4f46e5 -> var(--color-primary)', '#28292d -> var(--color-fg)']);
  });

  it('a variable that overrides a generated one should go', () => {
    expect(scan('a.css', ':root { --background: #fff; --mine: #fff }', ['shadcn'])).toEqual(['#fff -> remove --background', '#fff -> var(--card)']);
    expect(scan('a.css', ':root { --background: #fff }', ['css'])).toEqual(['#fff -> var(--color-surface)']);
  });
});

describe('scan: markup and scripts', () => {
  it('Tailwind: arbitrary values become utilities, with sign, side and opacity kept', () => {
    expect(scan('a.tsx', '<a className="hover:bg-[#4f46e5]/50 px-[16px] -mt-[8px] ml-[-8px] rounded-t-[12px] text-[0.8rem] text-[#28292d] shadow-[0_4px_12px_rgba(0,0,0,0.1)]" />')).toEqual([
      'bg-[#4f46e5]/50 -> bg-primary/50',
      'px-[16px] -> px-4',
      '-mt-[8px] -> -mt-2',
      'ml-[-8px] -> -ml-2',
      'rounded-t-[12px] -> rounded-t-md',
      'text-[0.8rem] -> text-sm',
      'text-[#28292d] -> text-fg',
      'shadow-[0_4px_12px_rgba(0,0,0,0.1)] -> shadow-md',
    ]);
  });

  it('Tailwind: the default palette is hard-coded too', () => {
    expect(scan('a.tsx', '<a className="bg-gray-100 text-gray-500 text-red-600 bg-green-100 bg-blue-500/20 border-slate-200 bg-white" />')).toEqual([
      'bg-gray-100 -> bg-surface-muted',
      'text-gray-500 -> text-fg-muted',
      'text-red-600 -> text-danger-text',
      'bg-green-100 -> bg-success-subtle',
      'bg-blue-500/20 -> bg-primary/20',
      'border-slate-200 -> border-border',
      'bg-white -> bg-surface',
    ]);
  });

  it('Tailwind: leaves the system, layout and scrims alone', () => {
    expect(scan('a.tsx', '<a className="bg-primary bg-primary-500 bg-neutral-100 p-4 w-[300px] grid-cols-[1fr_2fr] bg-black/50 bg-[var(--x)] [&>a]:p-4 rounded-[inherit]" />')).toEqual([]);
  });

  it('inline styles: strings, numbers and the shape Vue uses', () => {
    expect(scan('a.tsx', `<p style={{ padding: 12, color: '#28292d', marginTop: -8, zIndex: 100, width: 40 }} />`)).toEqual([
      '12px -> var(--space-3)',
      '#28292d -> var(--color-fg)',
      '-8px -> calc(var(--space-2) * -1)',
    ]);
    expect(scan('a.vue', `<template><p :style="{ gap: '12px' }" style="color: #28292d">x</p></template>\n<style scoped>.a { padding: 8px }</style>`)).toEqual([
      '12px -> var(--space-3)',
      '#28292d -> var(--color-fg)',
      '8px -> var(--space-2)',
    ]);
  });

  it('CSS-in-JS: reads the template around its holes', () => {
    expect(scan('a.ts', 'const A = styled.div<{ on: boolean }>`padding: ${(p) => ({ a: 1 }).a}px; color: #28292d; ${B}:hover { margin: 24px; }`; const c = "#4f46e5";')).toEqual([
      '#28292d -> var(--color-fg)',
      '24px -> var(--space-6)',
      '#4f46e5 -> var(--color-primary)',
    ]);
  });

  it.each([
    ['anchors, ids and selectors', `<a href="#decade" id="#facade" />; document.querySelector('#decade'); const tag = '#add';`],
    ['comments', `// const a = '#ff0000'\n/* '#ff0000' */ {/* <p style={{ padding: 13 }} /> */}`],
    ['urls', `const a = 'https://x.dev/#4f46e5'`],
    ['what cannot read a variable', `<meta name="theme-color" content="#4f46e5">`],
  ])('leaves %s alone', (_, text) => {
    expect(scan('a.tsx', text)).toEqual([]);
  });

  it('a glob does not start a comment', () => {
    expect(scan('a.ts', `const files = 'src/*.ts'; const c = '#4f46e5'; const g = '**/*.css';`)).toEqual(['#4f46e5 -> var(--color-primary)']);
  });
});

describe('scan: suggestions follow what the project emits', () => {
  const code = '<a className="bg-[#4f46e5] text-[13px]" style={{ color: \'#28292d\' }} />';

  it.each<[EmitTarget[], string[]]>([
    [['css'], ['bg-[#4f46e5] -> bg-[var(--color-primary)]', 'text-[13px] -> text-[length:var(--font-size-sm)]', '#28292d -> var(--color-fg)']],
    [['tailwind'], ['bg-[#4f46e5] -> bg-primary', 'text-[13px] -> text-sm', '#28292d -> var(--color-fg)']],
    [['shadcn'], ['bg-[#4f46e5] -> bg-primary', '#28292d -> var(--foreground)']],
    [['mui'], ['bg-[#4f46e5] -> bg-[var(--mui-palette-primary-main)]', '#28292d -> var(--mui-palette-text-primary)']],
    [['mui', 'css'], ['bg-[#4f46e5] -> bg-[var(--color-primary)]', 'text-[13px] -> text-[length:var(--font-size-sm)]', '#28292d -> var(--color-fg)']],
    [[], ['bg-[#4f46e5] -> bg-[var(--color-primary)]', 'text-[13px] -> text-[length:var(--font-size-sm)]', '#28292d -> var(--color-fg)']],
  ])('%j', (targets, expected) => {
    expect(scan('a.tsx', code, targets)).toEqual(expected);
  });

  it('every variable it suggests is declared by the emitted file', () => {
    const css = '.a { color: #be222a; background: #eaebee; border-color: #0486d3; padding: 5px 9px 13px 90px; font-size: 40px; border-radius: 7px; box-shadow: 0 1px 2px #0003 }';
    for (const target of ['css', 'tailwind', 'shadcn'] as const) {
      const system = buildSystem({ brandColor: '#4f46e5' }, {}, { outDir: 'kaava', targets: [target] });
      const emitted = renderTargets(system, [target])[0]!.content;
      const suggestions = createScanner(system).scan('a.css', css).map((f) => f.suggestion);
      expect(suggestions.length).toBeGreaterThan(2);
      for (const s of suggestions) expect(emitted, `${target}: ${s}`).toContain(`${/--[\w-]+/.exec(s!)![0]}:`);
    }
  });

  it('says how far off a token is, and when it only matches in the dark theme', () => {
    const dark = '#f66c66';
    const [exact, close, far, onlyDark] = scannerFor(['css']).scan('a.css', `.a { padding: 16px; padding: 15px; padding: 56px; background: ${dark} }`);
    expect(exact).toMatchObject({ match: 'exact', suggestion: 'var(--space-4)' });
    expect(exact).not.toHaveProperty('tokenValue');
    expect(close).toMatchObject({ match: 'close', tokenValue: '16px' });
    expect(far).toMatchObject({ match: 'far', tokenValue: '48px' });
    expect(onlyDark).toMatchObject({ match: 'exact', dark: true });
  });
});

describe('scan: positions, exceptions and the report', () => {
  it('points at the value itself', () => {
    const [a, b] = scannerFor(['css']).scan('a.css', '.a {\n  color: #28292d;\n  padding:\n    16px;\n}');
    expect([a!.line, a!.column, b!.line, b!.column]).toEqual([2, 10, 4, 5]);
  });

  it('kaava-ignore covers its own line, or the next when it stands alone', () => {
    expect(scan('a.css', '.a { color: #111 } /* kaava-ignore */\n.b { color: #28292d }\n/* kaava-ignore: logo */\n.c { color: #111 }')).toEqual(['#28292d -> var(--color-fg)']);
    expect(scan('a.tsx', '{/* kaava-ignore */}\n<a className="p-[13px]" />')).toEqual([]);
    expect(scan('a.css', '/* kaava-ignore-file */\n.a { color: #111 }')).toEqual([]);
  });

  it('counts everything but lists only up to the limit', () => {
    const scanner = scannerFor(['css']);
    const files = [{ file: 'a.css', findings: scanner.scan('a.css', '.a { padding: 16px 8px 4px }') }, { file: 'b.css', findings: [] }];
    const report = scanReport(files, scanner.kinds, 2);
    expect(report).toMatch(/^Found 3 hard-coded values in 1 of 2 files: 3 spacing\./);
    expect(report).toContain('… and 1 more.');
    expect(scanReport([files[1]!], scanner.kinds, 2)).toBe('No hard-coded values in 1 file.');
  });

  // Quadratic passes took over 20 seconds on input like this; linear ones take milliseconds, so the limit can be loose.
  it('does not stall on large or lopsided input', () => {
    const inputs: [string, string][] = [
      ['a.css', '.a{color:#28292d;padding:13px}'.repeat(5_000)],
      ['a.css', 'a:'.repeat(100_000)],
      ['a.css', `.a { padding: ${' '.repeat(200_000)}`],
      ['a.css', `.a { color: ${'var('.repeat(50_000)}`],
      ['a.css', '/* '.repeat(50_000)],
      ['a.tsx', 'style={{'.repeat(20_000)],
      ['a.tsx', '<style>'.repeat(20_000)],
      ['a.tsx', '<!-- '.repeat(20_000)],
      ['a.tsx', ' /* '.repeat(50_000)],
      ['a.tsx', '<meta '.repeat(20_000)],
      ['a.tsx', `${'a-'.repeat(50_000)}[`],
      ['a.tsx', 'styled'.repeat(20_000)],
      ['a.tsx', 'styled '.repeat(20_000)],
      ['a.tsx', 'css`'.repeat(20_000)],
    ];
    for (const [file, text] of inputs) {
      const start = performance.now();
      scannerFor(['tailwind']).scan(file, text);
      expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(5_000);
    }
  }, 60_000);
});

describe('scan: which files are read', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kaava-scan-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const put = async (...files: string[]) => {
    for (const file of files) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), '.a {}');
    }
  };
  const list = async (paths?: string[], exclude?: string[]) => (await readSources(dir, isScannable, paths, exclude)).map((f) => f.file);

  it('skips dependencies, build output, tests, other file types and what Kaava generated', async () => {
    await put('src/a.css', 'src/b.tsx', 'src/b.test.tsx', 'src/c.d.ts', 'src/d.min.css', 'src/e.json', 'node_modules/x/a.css', 'dist/a.css', '.next/a.css');
    for (const { file, content } of renderTargets(buildSystem({ brandColor: '#4f46e5' }), EMIT_TARGETS)) {
      await mkdir(path.join(dir, 'kaava'), { recursive: true });
      await writeFile(path.join(dir, 'kaava', file), content);
    }
    expect(await list()).toEqual(['src/a.css', 'src/b.tsx']);
  });

  it('honors .gitignore in a repository', async () => {
    await put('src/a.css', 'generated/b.css');
    await writeFile(path.join(dir, '.gitignore'), 'generated\n');
    execFileSync('git', ['init', '-q'], { cwd: dir });
    expect(await list()).toEqual(['src/a.css']);
  });

  it('takes files, directories and exclusions, and reads a path that is named directly', async () => {
    await put('src/a.css', 'src/ui/b.css', 'lib/c.css', 'dist/d.css');
    expect(await list(['src', 'dist/d.css'], ['src/ui'])).toEqual(['dist/d.css', 'src/a.css']);
    await expect(list(['nope'])).rejects.toThrow('"nope" does not exist');
  });

  it('never leaves the project, not even through a symlink', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'kaava-outside-'));
    try {
      await writeFile(path.join(outside, 'secret.css'), '.a { color: #111 }');
      await put('src/a.css');
      await symlink(outside, path.join(dir, 'link'));
      await symlink(path.join(outside, 'secret.css'), path.join(dir, 'src/secret.css'));
      expect(await list()).toEqual(['src/a.css']);
      await expect(list(['link'])).rejects.toThrow('outside the project root');
      await expect(list(['..'])).rejects.toThrow('outside the project root');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
