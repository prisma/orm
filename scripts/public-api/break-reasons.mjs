#!/usr/bin/env node
/**
 * Checks the advice in each break record's reason, which tells a user where an import goes:
 *
 * - every `@prisma/orm-*` path it names, other than the record's own, belongs to a package under
 *   `packages/9-public/@prisma` and is published;
 * - a reason that says its destination "publishes the same module" or "exports the same
 *   declarations" names a destination that exports every name the path exported, and names the new
 *   name of each one renamed.
 *
 * The names a removed path exported come from the upgrade test's `removed-paths.json`, and the
 * renames from the platform upgrade script's `RENAMED`.
 *
 * Usage: node scripts/public-api/break-reasons.mjs
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportOfLine } from './api-lines.mjs';

const MENTION = /`(@prisma\/orm-[a-z0-9-]+(?:\/[a-z0-9](?:[a-z0-9/_-]*[a-z0-9])?)?)`/g;
const SAME_DECLARATIONS = /import `([^`]+)`, which exports the same declarations/;
const SAME_MODULE = /import `([^`]+)`, which publishes the same module/;
const REMOVED_PATHS =
  'test/integration/test/upgrade-instructions/platform-paths-an-extension-uses/fixtures/removed-paths.json';
const PLATFORM_SCRIPT =
  'upgrade-instructions/pending/platform-paths-an-extension-uses/extension/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts';

const splitPath = (specifier) => {
  const [scope, name, ...rest] = specifier.split('/');
  return {
    packageName: `${scope}/${name}`,
    subpath: rest.length === 0 ? '.' : `./${rest.join('/')}`,
  };
};

/** A facade path's subpath under the platform package it forwarded: `family-contract` was the family's `contract`. */
const platformSubpath = (subpath) => subpath.replace(/^\.\/family-contract(?=\/|$)/, './contract');

/**
 * Each problem with the records' reasons, as `<package>: <path> <export>: <problem>`.
 *
 * `packages` is each published package's name, `exports`, exported names by subpath (`names`) and
 * break records; `removedNames` maps a removed platform path to the names it exported; `renamed`
 * maps an old name to its new one.
 */
export function reasonProblems(packages, { removedNames = {}, renamed = {} } = {}) {
  const byName = new Map(packages.map((entry) => [entry.name, entry]));
  const problems = [];
  for (const { name, records } of packages) {
    for (const record of records) {
      const where = `${name}: ${record.path} ${record.export}`;
      const own = record.path === '.' ? name : `${name}${record.path.slice(1)}`;
      for (const [, mention] of record.reason.matchAll(MENTION)) {
        if (mention === own) continue;
        const { packageName, subpath } = splitPath(mention);
        const target = byName.get(packageName);
        if (target === undefined)
          problems.push(`${where}: names ${mention}, of a package that is not ours`);
        else if (!Object.hasOwn(target.exports, subpath))
          problems.push(`${where}: names ${mention}, which is not published`);
      }
      const sameModule = SAME_MODULE.exec(record.reason);
      const sameDeclarations = SAME_DECLARATIONS.exec(record.reason);
      const claimed = sameModule?.[1] ?? sameDeclarations?.[1];
      if (claimed === undefined) continue;
      const destination = splitPath(claimed);
      const exported =
        byName.get(destination.packageName)?.names.get(destination.subpath) ?? new Set();
      const newNames = new Set(Object.values(renamed));
      // The same module: the destination is the module the path published, so its renamed names were renamed there,
      // and a name it lost is listed under it as a narrowed path.
      const sources =
        sameModule !== null
          ? Object.hasOwn(removedNames, claimed)
            ? [claimed]
            : []
          : Object.keys(removedNames).filter(
              (path) =>
                path !== claimed && splitPath(path).subpath === platformSubpath(record.path),
            );
      if (sameDeclarations !== null && sources.length !== 1) {
        problems.push(
          `${where}: claims the same declarations, but no single removed path matches it`,
        );
        continue;
      }
      const mentioned = (name) => record.reason.includes(`\`${name}\``);
      for (const old of sources.flatMap((path) => removedNames[path])) {
        const now = renamed[old] ?? old;
        if (!exported.has(now)) problems.push(`${where}: ${claimed} does not export ${now}`);
      }
      if (sameModule !== null)
        for (const now of exported)
          if (newNames.has(now) && !mentioned(now))
            problems.push(`${where}: does not say ${claimed} renamed a name to ${now}`);
      if (sameDeclarations !== null)
        for (const old of removedNames[sources[0]]) {
          const now = renamed[old] ?? old;
          if (now !== old && exported.has(now) && !mentioned(now))
            problems.push(`${where}: does not say ${old} is now ${now}`);
        }
    }
  }
  return problems;
}

function namesOf(apiText) {
  const names = new Map();
  for (const line of apiText.split('\n')) {
    if (line === '' || line.startsWith('#') || line.startsWith('(not')) continue;
    const { subpath, name } = exportOfLine(line);
    if (!names.has(subpath)) names.set(subpath, new Set());
    names.get(subpath).add(name);
  }
  return names;
}

export function publicPackages(root) {
  const base = join(root, 'packages/9-public/@prisma');
  return readdirSync(base)
    .filter((dir) => existsSync(join(base, dir, 'package.json')))
    .map((dir) => {
      const manifest = JSON.parse(readFileSync(join(base, dir, 'package.json'), 'utf8'));
      const breaks = join(base, dir, 'api-breaks.json');
      const api = join(base, dir, 'api.txt');
      return {
        name: manifest.name,
        exports: manifest.exports ?? {},
        names: existsSync(api) ? namesOf(readFileSync(api, 'utf8')) : new Map(),
        records: existsSync(breaks) ? JSON.parse(readFileSync(breaks, 'utf8')) : [],
      };
    });
}

export async function repositoryInputs(root) {
  const removedNames = Object.fromEntries(
    JSON.parse(readFileSync(join(root, REMOVED_PATHS), 'utf8')).map(({ path, names }) => [
      path,
      names,
    ]),
  );
  const { RENAMED } = await import(pathToFileURL(join(root, PLATFORM_SCRIPT)).href);
  return { removedNames, renamed: RENAMED };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), '../../..');
  const problems = reasonProblems(publicPackages(root), await repositoryInputs(root));
  for (const line of problems) console.error(line);
  if (problems.length > 0) process.exitCode = 1;
  else
    console.log(
      'api:break-reasons: every break reason names published paths, and each claim of the same module or declarations holds',
    );
}
