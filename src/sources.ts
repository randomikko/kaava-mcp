import { execFile } from 'node:child_process';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { GENERATED_MARKER, isInside } from './project.js';

const run = promisify(execFile);

const SKIPPED_DIRS = new Set(['node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'coverage', 'storybook-static', '__tests__', '__mocks__']);
const SKIPPED_FILES = /\.min\.\w+$|\.d\.[cm]?ts$|\.(?:test|spec)\.\w+$/;
/** Larger files are bundles or data, not something a person edits. */
const MAX_BYTES = 1024 * 1024;

const isSkipped = (relative: string): boolean => {
  const parts = relative.split(/[\\/]/);
  return SKIPPED_FILES.test(parts.at(-1)!) || parts.slice(0, -1).some((p) => SKIPPED_DIRS.has(p) || (p.startsWith('.') && p !== '.'));
};

/** Files git knows of or would add, so .gitignore is honored. Undefined outside a repository or without git. */
async function gitFiles(dir: string): Promise<string[] | undefined> {
  try {
    // fsmonitor is a command a repository's own config can name; listing files should not run it.
    const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
    const files = [...new Set(stdout.split('\0').filter(Boolean))];
    return files.length ? files : undefined;
  } catch {
    return undefined;
  }
}

async function walk(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isFile()) out.push(relative);
    else if (entry.isDirectory() && !isSkipped(path.join(relative, '_'))) out.push(...(await walk(dir, relative)));
  }
  return out;
}

export interface SourceFile {
  /** Relative to the project root. */
  file: string;
  text: string;
}

/**
 * Source files under the given project paths, sorted. Leaves out dependencies, build output, tests,
 * symlinks and files Kaava generated. A path that is named directly is read even if it would be skipped.
 */
export async function readSources(root: string, accepts: (file: string) => boolean, paths: string[] = ['.'], exclude: string[] = []): Promise<SourceFile[]> {
  const realRoot = await realpath(root);
  const locate = async (relative: string): Promise<string> => {
    const target = path.resolve(root, relative);
    const real = await realpath(target).catch(() => {
      throw new Error(`"${relative}" does not exist in ${root}.`);
    });
    if (!isInside(realRoot, real)) throw new Error(`"${relative}" is outside the project root (${root}).`);
    return real;
  };
  const excluded = await Promise.all(exclude.map(locate));

  const found = new Set<string>();
  for (const start of await Promise.all(paths.map(locate))) {
    if ((await lstat(start)).isFile()) {
      if (!accepts(start)) throw new Error(`${path.relative(realRoot, start)} is not a kind of file Kaava can read here.`);
      found.add(start);
      continue;
    }
    for (const file of (await gitFiles(start)) ?? (await walk(start))) {
      if (accepts(file) && !isSkipped(file)) found.add(path.join(start, file));
    }
  }

  const out: SourceFile[] = [];
  for (const file of [...found].sort()) {
    if (excluded.some((e) => isInside(e, file))) continue;
    const stat = await lstat(file).catch(() => undefined); // Git still lists a file that was just deleted.
    if (!stat?.isFile() || stat.size > MAX_BYTES) continue;
    const text = await readFile(file, 'utf8');
    // Only the head: an app stylesheet may hold a pasted Kaava block further down.
    if (!text.slice(0, 400).includes(GENERATED_MARKER)) out.push({ file: path.relative(realRoot, file), text });
  }
  return out;
}
