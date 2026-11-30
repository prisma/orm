#!/usr/bin/env node
// Usage: node scripts/public-api/internal-names.mjs
// Fails when a published package has an import path, an exported name or a member of an exported
// declaration whose name contains "internal". To a user the word says "not for you", yet the API
// check holds every published name to the compatibility promise, so a published name says what it
// is instead. Reads each package's `package.json` and committed `api.txt`, which `pnpm api:check`
// keeps equal to the build, so it needs no build.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareCodeUnits, exportOfLine } from './api-lines.mjs';

const INTERNAL = /internal/i;
const MEMBER =
  /^(?:[a-z]+ )*(?:property|method|getter|setter|accessor) (\[?[\w$]+\]?|'[^']*'|"[^"]*")/;

/** The member a line of `api.txt` describes, such as `isPrismaInvariantError` in `class InvariantError, readonly required property isPrismaInvariantError = true`. */
function memberOf(line, name) {
  const marker = ` ${name}, `;
  const at = line.indexOf(marker);
  if (at === -1) return undefined;
  return MEMBER.exec(line.slice(at + marker.length))?.[1];
}

/** Each import path, exported name and member of one package whose name contains "internal". */
export function internalNamesOf({ packageName, exports, apiText }) {
  const found = [];
  for (const subpath of Object.keys(exports ?? {})) {
    if (INTERNAL.test(subpath)) found.push(`${packageName}: import path ${subpath}`);
  }
  for (const line of apiText.split('\n')) {
    if (line === '' || line.startsWith('#') || line.startsWith('(not exported) ')) continue;
    const { subpath, name } = exportOfLine(line);
    if (name.startsWith('everything from ')) continue;
    if (INTERNAL.test(name)) found.push(`${packageName}: ${subpath} exports ${name}`);
    const member = memberOf(line, name);
    if (member !== undefined && INTERNAL.test(member))
      found.push(`${packageName}: ${subpath} ${name} has the member ${member}`);
  }
  return [...new Set(found)];
}

export function checkPublishedPackages(root) {
  const scope = join(root, 'packages', '9-public', '@prisma');
  const found = [];
  for (const folder of readdirSync(scope).sort(compareCodeUnits)) {
    const manifestFile = join(scope, folder, 'package.json');
    if (!existsSync(manifestFile)) continue;
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const apiFile = join(scope, folder, 'api.txt');
    const apiText = existsSync(apiFile) ? readFileSync(apiFile, 'utf8') : '';
    found.push(
      ...internalNamesOf({ packageName: manifest.name, exports: manifest.exports, apiText }),
    );
  }
  return found;
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const found = checkPublishedPackages(root);
  if (found.length === 0) {
    console.log('api:internal-names: no published path, name or member contains "internal"');
    return;
  }
  console.error(
    `api:internal-names: ${found.length} published path(s), name(s) or member(s) contain "internal". To a user the word says "not for you", but every published name is promised until the next major version; give each one a name that says what it is, or stop publishing it.`,
  );
  for (const entry of found) console.error(`  ${entry}`);
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
