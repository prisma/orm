import { deepStrictEqual } from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { packageKinds, packageLevels } from '../../packages/0-shared/publish-surface/src/levels.ts';
import { publicShells } from '../../packages/0-shared/publish-surface/src/shells.ts';
import { exportOfLine } from './api-lines.mjs';
import { keptExportsOf, readKeptLevelNames } from './kept-level-names.mjs';
import { LEVEL_NAME, memberOf } from './signature-levels.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const kept = readKeptLevelNames(root);

/** Each name below GA a GA package publishes: `<package> <path> <export>`, or `… <class>.<member>`. */
function publishedLevelNames() {
  const found = new Map();
  for (const [packageName, level] of packageLevels) {
    if (level !== 'ga') continue;
    const api = join(root, 'packages/9-public', packageName, 'api.txt');
    if (!existsSync(api)) continue;
    for (const line of readFileSync(api, 'utf8').split('\n')) {
      if (line === '' || line.startsWith('#')) continue;
      const { subpath, name } = exportOfLine(line);
      if (subpath === undefined) continue;
      if (LEVEL_NAME.test(name)) found.set(`${packageName} ${subpath} ${name}`, name);
      else {
        const member = memberOf(line, name);
        if (member !== undefined && LEVEL_NAME.test(member))
          found.set(`${packageName} ${subpath} ${name}.${member}`, member);
      }
    }
  }
  return found;
}

const extensionSources = () =>
  Object.entries(packageKinds(publicShells))
    .filter(([, kind]) => kind === 'extension' || kind === 'library-integration')
    .flatMap(([name]) =>
      (publicShells.get(name)?.packages.map(({ dir }) => dir) ?? [`packages/9-public/${name}`]).map(
        (dir) => ({ name, dir: join(root, dir, 'src') }),
      ),
    );

/** The words of each extension's source, by the extension's package name. */
function wordsByExtension() {
  const words = new Map();
  for (const { name, dir } of extensionSources()) {
    const own = words.get(name) ?? new Set();
    words.set(name, own);
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.[cm]?tsx?$/.test(file)) continue;
      for (const word of readFileSync(join(dir, file), 'utf8').match(/[\w$]+/g) ?? [])
        own.add(word);
    }
  }
  return words;
}

const listed = kept.flatMap(({ package: packageName, path, usedBy, exports, members }) =>
  [
    ...exports,
    ...Object.entries(members).flatMap(([owner, names]) =>
      names.map((member) => `${owner}.${member}`),
    ),
  ].map((name) => ({ usedBy, label: `${packageName} ${path} ${name}` })),
);

describe('the names below GA that keep working within a major version', () => {
  it('include every one our extensions use', () => {
    const listedFor = new Set(listed.map(({ usedBy, label }) => `${usedBy}: ${label}`));
    const used = [...wordsByExtension()].flatMap(([extension, words]) =>
      [...publishedLevelNames()]
        .filter(([, name]) => words.has(name))
        .map(([label]) => `${extension}: ${label}`),
    );

    deepStrictEqual(
      used.filter((each) => !listedFor.has(each)),
      [],
    );
  });

  it('are all still published, also when no extension uses one any more', () => {
    const published = publishedLevelNames();

    deepStrictEqual(
      listed.map(({ label }) => label).filter((label) => !published.has(label)),
      [],
    );
  });

  it('are given to the compatibility check by package and import path', () => {
    deepStrictEqual(
      keptExportsOf(
        [
          { package: '@prisma/orm-a', path: './runtime', exports: ['ea_open'], members: {} },
          { package: '@prisma/orm-b', path: '.', exports: ['ea_close'], members: {} },
        ],
        '@prisma/orm-a',
      ),
      [{ path: './runtime', name: 'ea_open' }],
    );
  });
});
