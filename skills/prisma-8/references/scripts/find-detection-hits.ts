#!/usr/bin/env node
/**
 * Prints the files of the project that a change's `detection` block of an upgrade guide finds, one path per line, relative to the working directory, which is the project root.
 *
 * Usage: node find-detection-hits.ts [--all] <glob> [<pattern>...] [--contains <text>...]
 *
 * A file is a hit when `glob` matches its path and any pattern, compiled with `new RegExp(pattern)` and no flags, matches its whole content, or its content contains any `--contains` text. With `--all`, for a detection with `anyMatch: false`, every pattern must match and every text be contained. Pass each pattern and text as it reads once decoded from the guide's YAML.
 *
 * It skips `node_modules` and `.git`, and does not follow symbolic links: a link to a file in the project is found through that file. A `**` in the glob does not enter a folder whose name starts with a dot, but a glob that names one, such as `.github/workflows/*.yml`, does.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';

const SKIPPED = new Set(['node_modules', '.git']);

function* projectFiles(dir: string, prefix: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory() && !SKIPPED.has(entry.name))
      yield* projectFiles(join(dir, entry.name), path);
    else if (entry.isFile()) yield path;
  }
}

function main(args: readonly string[]): number {
  const all = args[0] === '--all';
  const [glob, ...rest] = all ? args.slice(1) : args;
  if (glob === undefined || glob === '' || glob.startsWith('--')) {
    process.stderr.write(
      'Usage: node find-detection-hits.ts [--all] <glob> [<pattern>...] [--contains <text>...]\n',
    );
    return 1;
  }
  const split = rest.includes('--contains') ? rest.indexOf('--contains') : rest.length;
  const patterns = rest.slice(0, split).map((pattern) => new RegExp(pattern));
  const texts = rest.slice(split + 1);
  const root = process.cwd();
  const hits: string[] = [];
  for (const path of projectFiles(root, '')) {
    if (!matchesGlob(path, glob)) continue;
    const content = readFileSync(join(root, path), 'utf8');
    const results = [
      ...patterns.map((pattern) => pattern.test(content)),
      ...texts.map((text) => content.includes(text)),
    ];
    if (all ? results.every(Boolean) : results.some(Boolean)) hits.push(path);
  }
  process.stdout.write(
    hits
      .sort()
      .map((path) => `${path}\n`)
      .join(''),
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
