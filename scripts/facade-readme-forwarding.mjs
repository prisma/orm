#!/usr/bin/env node
/**
 * Writes the "Namespace | Forwards" table of each database facade's README from the facade's
 * forwarded paths in `packages/0-shared/publish-surface/src/shells.ts`, which also decide its
 * `exports`. With `--check`, writes nothing and fails when a README's table differs.
 *
 * Usage: node scripts/facade-readme-forwarding.mjs [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HEAD = '| Namespace | Forwards |\n| --- | --- |\n';
const SHELLS = 'packages/0-shared/publish-surface/src/shells.ts';

const published = (shell, entry, subpath) =>
  [shell, entry, subpath === '.' ? '' : subpath].filter((part) => part !== '').join('/');

/** Each facade's README table rows, from the shell definitions. */
export function forwardingTables(shells) {
  const owners = new Map();
  for (const [shell, definition] of shells)
    for (const mapping of definition.packages)
      owners.set(mapping.name, { shell, entry: mapping.entry });
  const tables = new Map();
  for (const [shell, definition] of shells) {
    if (definition.kind !== 'facade') continue;
    const same = new Map();
    const singles = [];
    for (const { package: internal, entry, subpaths } of definition.reexports ?? []) {
      const owner = owners.get(internal);
      if (owner === undefined) throw new Error(`${shell}: no shell publishes ${internal}`);
      for (const subpath of subpaths) {
        const path = `/${published('', entry, subpath).replace(/^\//, '')}`;
        const target = published(owner.shell, owner.entry, subpath);
        if (target === `${owner.shell}${path}`)
          same.set(owner.shell, [...(same.get(owner.shell) ?? []), path]);
        else singles.push([path, `| \`${path}\` | \`${target}\` |`]);
      }
    }
    const grouped = [...same].map(([owner, paths]) => {
      const sorted = paths.sort();
      return [
        sorted[0],
        sorted.length === 1
          ? `| \`${sorted[0]}\` | \`${owner}${sorted[0]}\` |`
          : `| ${sorted.map((path) => `\`${path}\``).join(', ')} | the same paths of \`${owner}\` |`,
      ];
    });
    const rows = [...singles, ...grouped].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    tables.set(definition.dir, `${HEAD}${rows.map(([, row]) => row).join('\n')}\n`);
  }
  return tables;
}

/** The README with its forwarding table replaced by `table`. */
export function withTable(readme, table, where) {
  const start = readme.indexOf(HEAD);
  if (start < 0) throw new Error(`${where} has no "Namespace | Forwards" table`);
  let end = start + HEAD.length;
  while (readme.startsWith('|', end)) {
    const next = readme.indexOf('\n', end);
    end = next < 0 ? readme.length : next + 1;
  }
  return `${readme.slice(0, start)}${table}${readme.slice(end)}`;
}

export async function staleReadmes(root, { write = false } = {}) {
  const { publicShells } = await import(pathToFileURL(join(root, SHELLS)).href);
  const stale = [];
  for (const [dir, table] of forwardingTables(publicShells)) {
    const file = join(root, dir, 'README.md');
    const readme = readFileSync(file, 'utf8');
    const next = withTable(readme, table, file);
    if (next === readme) continue;
    stale.push(join(dir, 'README.md'));
    if (write) writeFileSync(file, next);
  }
  return stale;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../..');
  const check = process.argv.includes('--check');
  const stale = await staleReadmes(root, { write: !check });
  for (const file of stale)
    console[check ? 'error' : 'log'](
      check
        ? `${file}: the forwarding table differs; run node scripts/facade-readme-forwarding.mjs`
        : file,
    );
  if (check && stale.length > 0) process.exitCode = 1;
}
