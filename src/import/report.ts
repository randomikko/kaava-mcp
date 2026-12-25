import { SOLID_ROLES } from '../audit.js';
import type { ContrastProblem, ImportResult } from './index.js';

const FORMAT = { shadcn: 'a shadcn/ui theme', tailwind: 'a Tailwind v4 theme', css: 'CSS variables', tokens: '' } as const;

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function some(items: string[], limit: number): string {
  return items.length > limit ? `${items.slice(0, limit).join(', ')} and ${items.length - limit} more` : items.join(', ');
}

/** `primary-subtle` and the like are named by their group when the whole group is new. */
function roleGroups(roles: string[]): string[] {
  const out: string[] = [];
  const left = new Set(roles);
  for (const s of SOLID_ROLES) {
    const group = [s, `${s}-hover`, `on-${s}`, `${s}-subtle`, `on-${s}-subtle`, `${s}-text`];
    if (!group.every((r) => left.has(r))) continue;
    out.push(s);
    group.forEach((r) => left.delete(r));
  }
  return [...left, ...out];
}

function problemLine({ mode, fg, hex, on, min, fix }: ContrastProblem, verb: string): string {
  const worst = Math.min(...on.map((o) => o.ratio));
  const moves = Object.entries(fix ?? {}).map(([key, value]) => `${key.replace(/^(?:light|dark):/, '').replace(/^color\./, '')} ${value}`);
  return `- [${mode}] ${fg} (${hex}) on ${on.map((o) => o.bg).join(', ')}: ${worst}:1${on.length > 1 ? ' at worst' : ''}, needs ${min}:1.${moves.length ? ` ${verb} ${moves.join(' and ')}.` : ''}`;
}

/** What an import found and did, for people and agents. */
export function importReport(result: ImportResult, files: string[]): string {
  const { placed, unplaced, problems, fixed } = result;
  const width = Math.min(34, Math.max(...placed.map((p) => p.variable.length)));
  const short = (v: string): string => (v.length > 60 ? `${v.slice(0, 57)}...` : v);
  const value = ({ token, light, dark }: (typeof placed)[number]): string =>
    token.startsWith('color.') && result.modes.length > 1 ? `${light ?? '-'} | ${dark ?? '-'}` : short((light ?? dark)!);
  const ramps = placed.filter((p) => p.token.startsWith('palette.'));
  const single = placed.filter((p) => !p.token.startsWith('palette.'));
  const rampLines = [...new Set(ramps.map((p) => p.token.split('.')[1]!))].map((ramp) => {
    const steps = ramps.filter((p) => p.token.startsWith(`palette.${ramp}.`));
    return `  ${steps[0]!.variable} ... ${steps.at(-1)!.variable}  ->  palette.${ramp} (${plural(steps.length, 'step')})`;
  });

  return [
    `Read ${files.join(', ')}: ${result.format === 'tokens' ? plural(result.count, 'design token') : `${plural(result.count, 'variable')}, ${FORMAT[result.format]}`}, ${result.modes.join(' and ')}.`,
    `Brand color: ${result.brief.brandColor}${result.brief.accent === result.brief.brandColor ? '. The theme has no accent color, so accent uses it too.' : `. Accent: ${result.brief.accent}`}`,
    ...result.notes.map((n) => `Note: ${n}`),
    '',
    `Carried over (${placed.length})${result.modes.length > 1 ? ', light | dark' : ''}:`,
    ...single.map((p) => `  ${p.variable.padEnd(width)}  ->  ${p.token}  ${value(p)}`),
    ...rampLines,
    ...(unplaced.length ? ['', `Not carried over (${unplaced.reduce((n, u) => n + u.variables.length, 0)}):`, ...unplaced.map((u) => `- ${some(u.variables, 6)}: ${u.reason}.`)] : []),
    ...(result.filled.length ? ['', `Not in the theme, so chosen by Kaava to fit: ${roleGroups(result.filled).join(', ')}.`] : []),
    ...(fixed.length ? ['', `Contrast fixed, by moving colors just far enough (${fixed.length}):`, ...fixed.map((p) => problemLine(p, 'Now'))] : []),
    '',
    problems.length
      ? `The theme's own colors fail WCAG 2.2 AA in ${plural(problems.length, 'place')}${fixed.length ? ' that could not be fixed' : ', kept as they are'}:`
      : 'Contrast: every pair Kaava checks passes WCAG 2.2 AA.',
    ...problems.map((p) => problemLine(p, 'Passes with')),
  ].join('\n');
}
