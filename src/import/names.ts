/**
 * What the variables of an existing theme are called, in terms of Kaava's roles. A name is only placed when
 * every word in it is understood; anything else is reported rather than guessed at.
 */

export const SUBJECTS = ['primary', 'accent', 'success', 'warning', 'danger', 'info'] as const;
export type Subject = (typeof SUBJECTS)[number];

/** Words that mean the same, by the word used in the tables below. */
const SYNONYMS: Record<string, string[]> = {
  primary: ['brand'],
  success: ['positive', 'good'],
  warning: ['warn', 'attention', 'caution'],
  danger: ['error', 'destructive', 'critical', 'negative', 'bad'],
  info: ['informative', 'information'],
  bg: ['background', 'fill', 'filled'],
  page: ['canvas', 'body', 'app'],
  surface: ['card', 'panel', 'paper', 'elevated', 'raised'],
  fg: ['foreground', 'text', 'ink', 'content'],
  muted: ['subtle', 'soft', 'weak', 'quiet', 'dim', 'alt', 'alternative', 'variant', 'container'],
  border: ['outline', 'stroke', 'divider', 'separator', 'line'],
  strong: ['emphasis', 'solid', 'bold'],
  ring: ['focus'],
  hover: ['hovered'],
  link: ['links', 'anchor'],
  on: ['contrast', 'inverse'],
  input: ['field', 'control'],
  neutral: ['gray', 'grey', 'slate', 'zinc', 'stone'],
};
const CANONICAL = new Map(Object.entries(SYNONYMS).flatMap(([word, others]) => [[word, word], ...others.map((o) => [o, word])] as [string, string][]));
/** Words that say nothing about the role. */
const FILLER = new Set(['color', 'colour', 'clr', 'default', 'base', 'main', 'rest', 'value', 'theme', 'enabled', 'interactive', 'static', 'intent', 'sentiment', 'feedback']);

const VOCABULARY = new Set([...CANONICAL.keys(), ...FILLER, 'secondary', 'font', 'radius', 'rounded', 'space', 'spacing', 'shadow', 'size', 'duration', 'chart', 'sidebar']);

/** `--bgColor-default` -> bg, color, default. A step is a word of its own: `gray100` -> gray, 100. */
export function wordsOf(name: string, prefix = ''): string[] {
  return name
    .slice(2 + prefix.length)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([a-z])(\d{2,3})(?![a-z\d])/gi, '$1-$2')
    .toLowerCase()
    .split(/[-_]+/)
    .filter(Boolean);
}

/** The namespace most names start with, such as `bs-` or `acme-`. */
export function sharedPrefix(names: string[]): string {
  const count = new Map<string, number>();
  for (const name of names) {
    const first = /^--([a-zA-Z\d]+)-/.exec(name)?.[1];
    if (first && !wordsOf(`--${first}`).some((w) => VOCABULARY.has(w))) count.set(first, (count.get(first) ?? 0) + 1);
  }
  const [prefix, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return n >= 3 && n >= names.length * 0.5 ? `${prefix}-` : '';
}

const key = (words: string[]): string => [...new Set(words)].sort().join(' ');
const table = (entries: Record<string, string[]>): Map<string, string> =>
  new Map(Object.entries(entries).flatMap(([role, names]) => names.map((n) => [key(n.split(' ')), role] as [string, string])));

const NEUTRAL_ROLES = table({
  bg: ['bg', 'page', 'page bg'],
  surface: ['surface', 'surface bg', 'page surface'],
  'surface-muted': ['surface muted', 'bg muted', 'surface bg muted', 'bg secondary', 'surface secondary', 'surface bg secondary'],
  fg: ['fg', 'fg page', 'fg surface', 'fg strong'],
  'fg-muted': ['fg muted', 'fg secondary'],
  border: ['border', 'border surface', 'border page'],
  'border-strong': ['border strong', 'border input'],
  ring: ['ring', 'border ring'],
  'primary-text': ['link', 'fg link'],
});

/** What is left of a name once the subject is taken out. */
const SUBJECT_ROLES = table({
  '*': ['', 'bg', 'strong', 'bg strong'],
  '*-hover': ['hover', 'bg hover', 'hover bg strong'],
  '*-subtle': ['muted', 'bg muted', 'bg surface', 'surface muted'],
  'on-*': ['on', 'fg on', 'bg on', 'fg bg on'],
  'on-*-subtle': ['muted on', 'fg muted on', 'bg fg muted on', 'fg strong'],
  '*-text': ['fg link', 'link'],
});

/**
 * A role name such as `surface` or `on-primary`, or one that only the value can settle:
 * `muted?` is a fill in some systems and text in others, and `primary-text?` may be text in that color or text on it.
 */
export type Reading = string;

export function colorRole(words: string[]): Reading | undefined {
  // daisyUI numbers its surfaces.
  const joined = words.filter((w) => w !== 'color').join(' ');
  if (joined === 'base 100') return 'bg';
  if (joined === 'base 200') return 'surface-muted';
  if (joined === 'base 300') return 'border';

  const known: string[] = [];
  words.forEach((word, i) => {
    // `body-color` and `muted-color` are the color of something's text, `border-color` that of the border.
    if (/^colou?r$/.test(word) && i === words.length - 1 && (i === 0 || ['page', 'muted', 'surface'].includes(CANONICAL.get(words[i - 1]!) ?? ''))) known.push('fg');
    else if (!FILLER.has(word)) known.push(CANONICAL.get(word) ?? word);
  });
  if (known.length === 0) return undefined;
  // Material: `on-surface` is the text on it. `bg-inverse` is not.
  if (known[0] === 'on' && words.find((w) => !FILLER.has(w)) === 'on' && /^(?:muted )?(?:bg|surface|page)$/.test(key(known.slice(1)))) return known.includes('muted') ? 'fg-muted' : 'fg';

  const subjects = known.filter((w) => (SUBJECTS as readonly string[]).includes(w) || w === 'secondary');
  // A plain interactive color is that of a neutral button, and `warning-alternative` can be any other shade.
  if (!subjects.some((s) => s !== 'secondary') && words.some((w) => /^(?:interactive|intent)$/.test(w))) return undefined;
  if (subjects.length && words.some((w) => /^(?:alternative|variant)$/.test(w))) return undefined;
  // `background-surface-neutral` is the plain one next to `-brand`. A neutral fill is a button.
  const plain = known.length > 1 && !subjects.length && !words.some((w) => /^fill(?:ed)?$/.test(w)) ? known.filter((w) => w !== 'neutral') : known;
  const neutral = NEUTRAL_ROLES.get(key(plain));
  if (/^muted(?: page)?$/.test(key(plain))) return 'muted?';
  if (neutral && !/foreground|content/.test(words.at(-1)!)) return neutral;
  if (neutral && subjects.length === 0) return neutral;
  if (subjects.length !== 1) return undefined;

  const subject = subjects[0]!;
  let rest = known.filter((w) => w !== subject);
  // `primary-foreground` and `primary-content` sit on the fill; `fgColor-primary` and `primary-text` may not.
  if (/^(?:foreground|content)$/.test(words.at(-1)!) && CANONICAL.get(words[0]!) !== 'fg') rest = [...rest, 'on'];
  if (key(rest) === 'fg') return `${subject}-text?`;
  // `surface-danger` is a tint; `surface-primary` is as likely the main surface.
  if (key(rest) === 'surface') return subject === 'primary' || subject === 'accent' ? undefined : `${subject}-subtle`;
  return SUBJECT_ROLES.get(key(rest))?.replace('*', subject);
}

export const RAMP_STEP = /^(?:50|[1-9]00|950)$/;

/** `--color-brand-500` -> stem `brand`, step 500. */
export function rampStep(words: string[]): { stem: string; step: string } | undefined {
  const step = words.at(-1)!;
  if (words.length < 2 || !/^\d{1,3}$/.test(step)) return undefined;
  const stem = words.slice(0, -1).filter((w) => !/^colou?r$|^palette$/.test(w)).join('-');
  return stem ? { stem, step } : undefined;
}

/** The Kaava ramp a scale is named after, when its name says so. */
export function rampFor(stem: string): string | undefined {
  const word = CANONICAL.get(stem) ?? stem;
  if (word === 'key') return 'primary';
  return word === 'neutral' || (SUBJECTS as readonly string[]).includes(word) ? word : undefined;
}

const SIZE_WORDS: Record<string, string> = { small: 'sm', medium: 'md', normal: 'md', large: 'lg', xxl: '2xl', xxxl: '3xl' };
const TYPE_SIZE = /^(?:xs|sm|base|md|lg|xl|[2-5]xl)$/;

const sized = (words: string[]): string[] => words.map((w) => SIZE_WORDS[w] ?? w);

/** Token path for a length, number or duration, or undefined. `md` type sizes come back as `font.size.md`. */
export function quantityToken(name: string, words: string[], unit: string): string | undefined {
  const w = sized(words);
  const last = w.at(-1)!;
  // Tailwind: `--text-sm--line-height`.
  const paired = /--(line-height|letter-spacing)$/.exec(name)?.[1];
  if (paired) {
    const size = w.at(-3)!;
    return w.length === 4 && w[0] === 'text' && TYPE_SIZE.test(size) ? `font.${paired === 'line-height' ? 'lineHeight' : 'tracking'}.${size}` : undefined;
  }
  if (unit === 'ms') {
    if (!/^(?:duration|transition|speed)$/.test(w[0]!)) return undefined;
    const speed = { fast: 'fast', slow: 'slow', base: 'base', md: 'base', default: 'base' }[last];
    return w.length === 1 ? 'duration.base' : w.length === 2 && speed ? `duration.${speed}` : undefined;
  }
  if (w.some((x) => /^(?:radius|rounded|corner|corners)$/.test(x))) {
    const rest = w.filter((x) => !/^(?:radius|rounded|corner|corners|border|default|base)$/.test(x));
    if (rest.length === 0) return 'radius.control';
    if (rest.length > 1) return undefined;
    const what = rest[0]!;
    if (/^(?:sm|md|lg|xl)$/.test(what)) return `radius.${what}`;
    if (/^(?:none|0)$/.test(what)) return 'radius.none';
    if (/^(?:full|pill|round|circle|max)$/.test(what)) return 'radius.full';
    if (/^(?:field|control|button|input|element|interactive)$/.test(what)) return 'radius.control';
    if (/^(?:card|box|surface|container|panel)$/.test(what)) return 'radius.surface';
    return undefined;
  }
  if (key(w) === 'border width') return 'border.width';
  const rest = w.filter((x) => !/^(?:font|text|fs)$/.test(x));
  if (rest.length === w.length && !/^line$/.test(w[0]!)) return undefined;
  if (unit === '') {
    if (rest[0] === 'weight' && rest.length === 2) {
      const weight = { md: 'medium', regular: 'regular', medium: 'medium', semibold: 'semibold', bold: 'bold', heading: 'heading' }[words.at(-1) === 'normal' ? 'regular' : words.at(-1)!];
      return weight && `font.weight.${weight}`;
    }
    if (rest[0] === 'line' && rest[1] === 'height') return rest.length === 2 ? 'font.lineHeight.base' : rest.length === 3 && TYPE_SIZE.test(last) ? `font.lineHeight.${last}` : undefined;
    return undefined;
  }
  const size = rest.filter((x) => x !== 'size');
  if (size.length === 0) return rest.length === 1 ? 'font.size.base' : undefined;
  return size.length === 1 && TYPE_SIZE.test(size[0]!) ? `font.size.${size[0]}` : undefined;
}

/** Which of Kaava's font families a variable holds. */
export function fontFamily(words: string[]): 'sans' | 'mono' | 'display' | undefined {
  if (!words.some((w) => w === 'font' || w === 'family')) return undefined;
  const rest = words.filter((w) => !/^(?:font|family|stack|default|base)$/.test(w));
  const what = rest.join(' ');
  if (/^(?:|sans|sans serif|body|text|ui)$/.test(what)) return 'sans';
  if (/^(?:mono|monospace|code)$/.test(what)) return 'mono';
  if (/^(?:display|heading|headings|title)$/.test(what)) return 'display';
  return undefined;
}

/** Channel copies such as `--primary-rgb` repeat a color that is there under its own name. */
export const isChannel = (words: string[]): boolean => words.length > 1 && /^(?:rgb|hsl|h|s|l|a|lch|oklch|channels?)$/.test(words.at(-1)!);

/** What a name is about, when it was not placed. */
export function topic(words: string[]): 'spacing' | 'shadow' | undefined {
  if (words.includes('shadow') || words.includes('elevation')) return 'shadow';
  if (words.some((w) => w === 'letter' || w === 'word')) return undefined;
  return words.some((w) => /^(?:space|spacing|gap|gutter)$/.test(w)) ? 'spacing' : undefined;
}
