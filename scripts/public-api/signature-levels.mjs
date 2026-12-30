#!/usr/bin/env node
// Usage: node scripts/public-api/signature-levels.mjs
// Fails when the signature of a GA API names a type below GA, directly or through a declaration
// the signature reaches that is not exported itself, which `api.txt` lists as `(not exported)`. A GA API is an export of a GA package
// whose name, and whose member's name, carries no level word (`ea_`, `preview_`, `rc_`, capitalised
// on a type). A change to the type below GA would break the GA API's users, and GA promises that
// does not happen (ADR 330). Reads each GA package's committed `api.txt`, which `pnpm api:check`
// keeps equal to the build, so it needs no build.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageLevels } from '../../packages/0-shared/publish-surface/src/levels.ts';
import { compareCodeUnits, exportOfLine } from './api-lines.mjs';

export const LEVEL_NAME = /^(?:ea|preview|rc|Ea|Preview|Rc)_/;
const LEVEL_TYPE = /(?<![\w$])(?:Ea|Preview|Rc)_[\w$]+/g;
const MEMBER =
  /^(?:[a-z]+ )*(?:property|method|getter|setter|accessor) (?:\[([\w$]+)\]|'([^']*)'|"([^"]*)"|([\w$]+))/;

export function memberOf(line, name) {
  const marker = ` ${name}, `;
  const at = line.indexOf(marker);
  if (at === -1) return undefined;
  const match = MEMBER.exec(line.slice(at + marker.length));
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3] ?? match[4]);
}

/** Each line of a GA package's `api.txt` where an API with no level in its name names a type below GA. */
export function signaturesNamingLevelsOf({ packageName, apiText }) {
  const found = [];
  for (const line of apiText.split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    const { subpath, name } = exportOfLine(line);
    if (name.startsWith('everything from ') || LEVEL_NAME.test(name)) continue;
    const member = memberOf(line, name);
    if (member !== undefined && LEVEL_NAME.test(member)) continue;
    const types = [...new Set(line.match(LEVEL_TYPE) ?? [])];
    if (types.length > 0)
      found.push(
        `${packageName}: ${subpath ?? '(not exported)'} ${member === undefined ? name : `${name}.${member}`} names ${types.join(', ')}`,
      );
  }
  return found;
}

export function checkPublishedPackages(root) {
  const scope = join(root, 'packages', '9-public', '@prisma');
  const found = [];
  for (const folder of readdirSync(scope).sort(compareCodeUnits)) {
    const packageName = `@prisma/${folder}`;
    if (packageLevels.get(packageName) !== 'ga') continue;
    const apiFile = join(scope, folder, 'api.txt');
    if (!existsSync(apiFile)) continue;
    found.push(
      ...signaturesNamingLevelsOf({ packageName, apiText: readFileSync(apiFile, 'utf8') }),
    );
  }
  return found;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const found = checkPublishedPackages(root);
  if (found.length === 0) {
    console.log('api:signature-levels: no GA signature names a type below GA');
    return;
  }
  console.error(
    `api:signature-levels: ${found.length} GA API(s) name a type below GA, which a later release may change and so break them (ADR 330). Give the API the same level in its name, or keep the type out of its signature.`,
  );
  for (const entry of found) console.error(`  ${entry}`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
