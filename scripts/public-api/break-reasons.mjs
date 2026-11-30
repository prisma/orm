#!/usr/bin/env node
/**
 * Fails when the reason of a break record names a `@prisma/orm-*` path that is not published, other
 * than the record's own path. A reason tells the user where an import goes, so it must name a path
 * they can import.
 *
 * Usage: node scripts/public-api/break-reasons.mjs
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MENTION = /`(@prisma\/orm-[a-z0-9-]+(?:\/[a-z0-9](?:[a-z0-9/_-]*[a-z0-9])?)?)`/g;

/** Each `<package>: <path> <export> -> <unpublished path>` the records' reasons name. */
export function unpublishedDestinations(packages) {
  const exportsOf = new Map(
    packages.map(({ name, exports }) => [name, new Set(Object.keys(exports))]),
  );
  const found = [];
  for (const { name, records } of packages) {
    for (const record of records) {
      const own = record.path === '.' ? name : `${name}${record.path.slice(1)}`;
      for (const [, mention] of record.reason.matchAll(MENTION)) {
        const [scope, packageName, ...rest] = mention.split('/');
        const published = exportsOf.get(`${scope}/${packageName}`);
        if (published === undefined || mention === own) continue;
        if (!published.has(rest.length === 0 ? '.' : `./${rest.join('/')}`))
          found.push(`${name}: ${record.path} ${record.export} -> ${mention}`);
      }
    }
  }
  return found;
}

export function publicPackages(root) {
  const base = join(root, 'packages/9-public/@prisma');
  return readdirSync(base)
    .filter((dir) => existsSync(join(base, dir, 'package.json')))
    .map((dir) => {
      const manifest = JSON.parse(readFileSync(join(base, dir, 'package.json'), 'utf8'));
      const breaks = join(base, dir, 'api-breaks.json');
      return {
        name: manifest.name,
        exports: manifest.exports ?? {},
        records: existsSync(breaks) ? JSON.parse(readFileSync(breaks, 'utf8')) : [],
      };
    });
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = unpublishedDestinations(
    publicPackages(resolve(fileURLToPath(import.meta.url), '../../..')),
  );
  for (const line of found) console.error(line);
  if (found.length > 0) process.exitCode = 1;
  else console.log('api:break-reasons: every path a break reason names is published');
}
