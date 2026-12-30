#!/usr/bin/env node
/**
 * Checks the advice in each break record's reason, which tells a user where an import goes:
 *
 * - every `@prisma/orm-*` path it names, other than the record's own, belongs to a package under
 *   `packages/9-public/@prisma` and is published;
 * - a reason that says its destination "publishes the same module" names each name that module
 *   no longer exports since the last release, and the new name of each one renamed;
 * - a reason that says its destination "exports the same declarations" names a destination that
 *   exports every name the removed path exported, and the new name of each one renamed;
 * - a reason that says a path "is still published but no longer exports N of its names" has N
 *   right.
 *
 * A name a path no longer exports since the last release is one this change took from it, or one
 * its package's own break records name at that path that the path's `api.txt` no longer lists.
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
const NARROWED = /`([^`]+)`, is still published but no longer exports (\d+) of its names/;
const REMOVED_PATHS =
  'test/integration/test/upgrade-instructions/platform-paths-an-extension-uses/fixtures/removed-paths.json';
const PLATFORM_SCRIPT =
  'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts';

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
  const newNames = new Set(Object.values(renamed));
  /**
   * The names `specifier` exported at the last release and no longer exports under any name: those
   * this change took from it (`removedNames`) and those its package's own break records name there.
   */
  const lostSinceRelease = (specifier) => {
    const { packageName, subpath } = splitPath(specifier);
    const entry = byName.get(packageName);
    if (entry === undefined) return [];
    const exported = entry.names.get(subpath) ?? new Set();
    const candidates = new Set([
      ...(removedNames[specifier] ?? []),
      ...entry.records
        .filter((other) => other.path === subpath && other.export !== '*')
        .map((other) => other.export),
    ]);
    return [...candidates].filter(
      (old) => !exported.has(old) && !exported.has(renamed[old] ?? old),
    );
  };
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
      const mentioned = (word) => record.reason.includes(`\`${word}\``);
      const narrowed = NARROWED.exec(record.reason);
      if (narrowed !== null) {
        const lost = lostSinceRelease(narrowed[1]);
        if (lost.length !== Number(narrowed[2]))
          problems.push(
            `${where}: says ${narrowed[1]} lost ${narrowed[2]} names; it lost ${lost.length}`,
          );
      }
      const sameModule = SAME_MODULE.exec(record.reason);
      const sameDeclarations = SAME_DECLARATIONS.exec(record.reason);
      const claimed = sameModule?.[1] ?? sameDeclarations?.[1];
      if (claimed === undefined) continue;
      const destination = splitPath(claimed);
      const exported =
        byName.get(destination.packageName)?.names.get(destination.subpath) ?? new Set();
      if (sameModule !== null) {
        // The destination is the module the path published: what it lost since the release and what
        // it renamed are what the path's users lose and see renamed.
        for (const lost of lostSinceRelease(claimed))
          if (!mentioned(lost))
            problems.push(
              `${where}: ${claimed} no longer exports ${lost}, which the reason does not name`,
            );
        for (const now of exported)
          if (newNames.has(now) && !mentioned(now))
            problems.push(`${where}: does not say ${claimed} renamed a name to ${now}`);
        continue;
      }
      const sources = Object.keys(removedNames).filter(
        (path) => path !== claimed && splitPath(path).subpath === platformSubpath(record.path),
      );
      if (sources.length !== 1) {
        problems.push(
          `${where}: claims the same declarations, but no single removed path matches it`,
        );
        continue;
      }
      for (const old of removedNames[sources[0]]) {
        const now = renamed[old] ?? old;
        if (!exported.has(now)) problems.push(`${where}: ${claimed} does not export ${now}`);
        else if (now !== old && !mentioned(now))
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
