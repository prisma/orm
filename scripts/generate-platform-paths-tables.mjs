#!/usr/bin/env node
/**
 * Writes the data of the `platform-paths-an-extension-uses` change: the `PATHS` table in both copies
 * of its upgrade script, and the test's `fixtures/removed-paths.json` and
 * `fixtures/names-without-a-home.json`. Run it after a build and `pnpm api:update`, and again
 * after each merge of `main`, from the repository root:
 *
 *   node test/integration/test/upgrade-instructions/platform-paths-an-extension-uses/generate-tables.mjs [base]
 *
 * `base` is the commit of `main` this branch last merged, `origin/main` by default. A path is in the
 * table when release 8.0.0-rc.25 and `base` both publish it and the build either does not publish
 * it or no longer exports some of its names. Each of its names that rc.25 published goes to a path
 * the build publishes with the same declaration, or to `null`.
 *
 * The names rc.25 published are read from that release's packages under `.api-compat/`, which
 * `pnpm api:compat --only @prisma/orm-framework,@prisma/orm-family-sql,@prisma/orm-target-postgres,@prisma/orm-toolchain`
 * installs. Commit the result; the commit's formatter lays out the table.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { exportOfLine } from '../../../../../scripts/public-api/api-lines.mjs';

const PACKAGES = [
  '@prisma/orm-framework',
  '@prisma/orm-family-sql',
  '@prisma/orm-target-postgres',
  '@prisma/orm-toolchain',
];
const RELEASE = '8.0.0-rc.25';
const HERE = 'test/integration/test/upgrade-instructions/platform-paths-an-extension-uses';
const SCRIPTS = ['app', 'extension'].map(
  (audience) =>
    `upgrade-instructions/pending/platform-paths-an-extension-uses/${audience}/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts`,
);
const STORE = '.api-compat/node_modules/.pnpm';

const base = process.argv[2] ?? 'origin/main';
const { RENAMED } = await import(pathToFileURL(resolve(SCRIPTS[1])).href);
const show = (ref, file) =>
  execFileSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 28 });
const exportsOf = (manifest) => Object.keys(JSON.parse(manifest).exports ?? {});

/** The declaration lines of each `<subpath>\0<name>` in an `api.txt`. */
function declarations(apiText) {
  const found = new Map();
  for (const line of apiText.split('\n')) {
    if (line === '' || line.startsWith('#') || line.startsWith('(not')) continue;
    const { subpath, name } = exportOfLine(line);
    if (!/^[\w$]+$/.test(name)) continue;
    const key = `${subpath}\0${name}`;
    found.set(key, [...(found.get(key) ?? []), line.slice(subpath.length + 2)]);
  }
  return found;
}

/** Each `<subpath>\0<name>` the package published at the release, read with TypeScript's checker. */
function releaseNames(packageName) {
  const folder = readdirSync(STORE).find((entry) =>
    entry.startsWith(`${packageName.replace('/', '+')}@${RELEASE}`),
  );
  if (folder === undefined)
    throw new Error(
      `${packageName}@${RELEASE} is not under ${STORE}; run pnpm api:compat --only ${packageName}`,
    );
  const dir = resolve(STORE, folder, 'node_modules', packageName);
  const entries = Object.entries(
    JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).exports,
  )
    .filter(([subpath, target]) => subpath !== './package.json' && typeof target === 'string')
    .map(([subpath, target]) => [subpath, resolve(dir, target.replace(/\.mjs$/, '.d.mts'))]);
  const program = ts.createProgram(
    entries.map(([, file]) => file),
    { noEmit: true, skipLibCheck: true },
  );
  const checker = program.getTypeChecker();
  const names = new Set();
  for (const [subpath, file] of entries) {
    const source = program.getSourceFile(file);
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (module === undefined) continue;
    for (const symbol of checker.getExportsOfModule(module))
      names.add(`${subpath}\0${symbol.name}`);
  }
  return names;
}

const renamedText = (text) => {
  let result = text;
  for (const [from, to] of Object.entries(RENAMED))
    result = result.replace(new RegExp(`\\b${from}\\b`, 'g'), to);
  return result
    .replace(/\bisPrismaInternalError\b/g, 'isPrismaInvariantError')
    .replace(/__@internal\/sql-contract\/typeMaps@__/g, '__prismaSqlTypeMaps__');
};
const sameLines = (lines) => lines.slice().sort().join('\n');

const currentApi = new Map();
function publishesName(specifier, name) {
  const [scope, packageName, ...rest] = specifier.split('/');
  const dir = `packages/9-public/${scope}/${packageName}`;
  if (!currentApi.has(dir)) {
    try {
      currentApi.set(dir, {
        exports: exportsOf(readFileSync(join(dir, 'package.json'), 'utf8')),
        api: declarations(readFileSync(join(dir, 'api.txt'), 'utf8')),
      });
    } catch {
      currentApi.set(dir, { exports: [], api: new Map() });
    }
  }
  const subpath = rest.length === 0 ? '.' : `./${rest.join('/')}`;
  const { exports, api } = currentApi.get(dir);
  return exports.includes(subpath) && api.has(`${subpath}\0${name}`);
}

const table = [];
const withoutAHome = {};
const removedPaths = [];
for (const packageName of PACKAGES) {
  const dir = `packages/9-public/${packageName}`;
  const atRelease = releaseNames(packageName);
  const releasePaths = exportsOf(show(`v${RELEASE}`, `${dir}/package.json`));
  const basePaths = exportsOf(show(base, `${dir}/package.json`));
  const nowPaths = exportsOf(readFileSync(join(dir, 'package.json'), 'utf8'));
  const before = declarations(show(base, `${dir}/api.txt`));
  const after = declarations(readFileSync(join(dir, 'api.txt'), 'utf8'));
  for (const subpath of releasePaths.filter(
    (path) => basePaths.includes(path) && path !== './package.json',
  )) {
    const path = subpath === '.' ? packageName : `${packageName}${subpath.slice(1)}`;
    const removed = !nowPaths.includes(subpath);
    const names = [...before.keys()]
      .filter((key) => key.startsWith(`${subpath}\0`) && atRelease.has(key))
      .map((key) => key.split('\0')[1]);
    const destinations = {};
    for (const name of names) {
      const newName = RENAMED[name] ?? name;
      if (!removed && after.has(`${subpath}\0${newName}`)) continue;
      const lines = before.get(`${subpath}\0${name}`);
      const longestFirst = (keys) =>
        keys.map((key) => key.split('\0')[0]).sort((a, b) => b.length - a.length);
      const homesNow = longestFirst(
        [...after]
          .filter(
            ([key, other]) =>
              key.endsWith(`\0${newName}`) &&
              sameLines(other) === sameLines(lines.map(renamedText)),
          )
          .map(([key]) => key),
      );
      const homesBefore = longestFirst(
        [...before]
          .filter(([key, other]) => {
            const [otherPath] = key.split('\0');
            return (
              otherPath !== subpath &&
              key.endsWith(`\0${name}`) &&
              sameLines(other) === sameLines(lines) &&
              nowPaths.includes(otherPath) &&
              after.has(`${otherPath}\0${newName}`)
            );
          })
          .map(([key]) => key),
      );
      const [home] = homesNow.length > 0 ? homesNow : homesBefore;
      let destination = home === undefined ? null : `${packageName}${home.slice(1)}`;
      if (destination === null) {
        const forward = lines
          .map((line) => /^export (?:type )?[\w$]+ from (\S+)$/.exec(line)?.[1])
          .find((specifier) => specifier !== undefined);
        if (forward !== undefined && publishesName(forward, newName)) destination = forward;
      }
      destinations[name] = destination;
    }
    if (!removed && Object.keys(destinations).length === 0) continue;
    const homes = [...new Set(Object.values(destinations))];
    if (removed && homes.length <= 1) {
      const to = homes[0] ?? null;
      table.push(`  '${path}': { removed: true, to: ${to === null ? 'null' : `'${to}'`} },`);
    } else {
      const entries = Object.entries(destinations).sort(([a], [b]) => a.localeCompare(b));
      table.push(
        `  '${path}': {\n    removed: ${removed},\n    to: null,\n    names: {\n${entries
          .map(([name, to]) => `      ${name}: ${to === null ? 'null' : `'${to}'`},`)
          .join('\n')}\n    },\n  },`,
      );
    }
    const gone = Object.entries(destinations)
      .filter(([, to]) => to === null)
      .map(([name]) => name)
      .sort();
    if (gone.length > 0) withoutAHome[path] = gone;
    removedPaths.push({ path, names: names.sort() });
  }
}

const OPEN = 'export const PATHS: Readonly<Record<string, Destination>> = {\n';
for (const script of SCRIPTS) {
  const text = readFileSync(script, 'utf8');
  const start = text.indexOf(OPEN) + OPEN.length;
  const end = text.indexOf('\n};\n', start);
  if (start < OPEN.length || end < 0) throw new Error(`${script} has no PATHS table`);
  writeFileSync(script, `${text.slice(0, start)}${table.join('\n')}${text.slice(end)}`);
}
writeFileSync(
  join(HERE, 'fixtures/names-without-a-home.json'),
  `${JSON.stringify(withoutAHome, null, 2)}\n`,
);
writeFileSync(
  join(HERE, 'fixtures/removed-paths.json'),
  `${JSON.stringify(removedPaths, null, 2)}\n`,
);
console.log(
  `${removedPaths.length} paths, ${table.filter((entry) => entry.includes('removed: true')).length} removed, ${Object.values(withoutAHome).flat().length} names without a home`,
);
