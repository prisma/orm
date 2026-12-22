#!/usr/bin/env node
/**
 * Applies the platform packages' renames to code inside this repository, which imports the
 * `@internal/*` workspace names that no user sees. For a branch started before the renames.
 *
 * Usage: node scripts/codemods/platform-internal-names.mjs <folder> [...more]
 *
 * Rewrites each `.ts`, `.mts`, `.cts`, `.tsx`, `.js` and `.mjs` file under the folders, skipping
 * `node_modules` and `dist`, and prints each file it changed. Running it twice changes nothing.
 *
 * - `@internal/utils/internal-error` becomes `@internal/utils/invariant-error`, and
 *   `@internal/contract/internal/format-version` becomes `@internal/contract/stored-format`.
 *   `convertContractDocument` and the other names `@internal/contract/format-version` also
 *   exports must then be imported from there; the type checker names each one.
 * - In a file that imports a renamed name from a workspace package, every use of it is renamed,
 *   and so is a subclass's call of a `SqlRuntimeBase` member that took the `ea_` prefix.
 *   The published upgrade script does the same for the `@prisma/orm-*` names.
 */
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PATHS = {
  '@internal/utils/internal-error': '@internal/utils/invariant-error',
  '@internal/contract/internal/format-version': '@internal/contract/stored-format',
};

export const NAMES = {
  InternalError: 'InvariantError',
  isInternalError: 'isInvariantError',
  isPrismaInternalError: 'isPrismaInvariantError',
  PreparedStatementInternals: 'LoweredPreparedStatement',
  SqlParamRefMutatorInternal: 'SqlRuntimeParamRefMutator',
  MongoParamRefMutatorInternal: 'MongoRuntimeParamRefMutator',
  SupabaseInternalDb: 'SupabaseSchemasDb',
  SupabaseExtensionContract: 'SupabaseSchemasContract',
};

const SEAM = [
  'beginTransactionOn',
  'connectionActivitySource',
  'connectionRoute',
  'startActivityOnRoute',
];

const word = (name) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`, 'g');
const importsFromWorkspace = (source, name) =>
  new RegExp(
    `\\bimport\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])${name}(?![\\w$])[^}]*\\}\\s*from\\s*['"]@internal\\/`,
  ).test(source);

export function rewrite(source) {
  let result = source;
  for (const [from, to] of Object.entries(PATHS))
    result = result.replaceAll(`'${from}'`, `'${to}'`);
  for (const [from, to] of Object.entries(NAMES))
    if (importsFromWorkspace(result, from) || from === 'isPrismaInternalError')
      result = result.replace(word(from), to);
  if (/\bextends\s+(?:SqlRuntimeBase|Ea_PostgresRuntimeImpl|PostgresRuntimeImpl)\b/.test(result))
    for (const member of SEAM)
      result = result.replace(new RegExp(`(?<=\\.)${member}(?![\\w$])`, 'g'), `ea_${member}`);
  return result;
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(ts|mts|cts|tsx|js|mjs)$/.test(entry.name)) yield path;
  }
}

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === realpathSync(process.argv[1])
) {
  for (const dir of process.argv.slice(2)) {
    for (const file of files(dir)) {
      const source = readFileSync(file, 'utf8');
      const result = rewrite(source);
      if (result === source) continue;
      writeFileSync(file, result);
      console.log(file);
    }
  }
}
