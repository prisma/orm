/**
 * The `.gitattributes` entries written for a freshly initialised project
 * (FR3.4). Mirrors the relevant subset of the repo-root
 * [`.gitattributes`](../../../../../../../../.gitattributes):
 *
 * - **Today**: `contract.json`, `contract.d.ts` are emitted on every
 *   `prisma contract emit`. Marking them `linguist-generated`
 *   keeps GitHub's diff stats honest and collapses the file in code
 *   review by default.
 * - **Forward-looking**: `ops.json`, `ops.source.json`, `migration.json` are not
 *   emitted by `init` but by `migration plan`, `migration new` and running a
 *   `migration.ts`. Adding them now means the file does not need to be
 *   amended when the first migration lands.
 *
 * `ARTIFACT_FILENAMES` entries are written relative to the schema
 * directory so a user who runs `init --schema-path db/contract.prisma`
 * gets `db/contract.json linguist-generated` — not the workspace-glob
 * form `<glob>/contract.json` (which would over-match any unrelated
 * `contract.json` the user has elsewhere) and not the absolute
 * `DEFAULT_CONTRACT_SOURCE_DIR/contract.json` (which would silently
 * break for a non-default schema path).
 *
 * The files of the migration packages and the migration contract snapshot
 * store (`migrations/snapshots/<hex>/`) are anchored to the migrations root
 * instead, which `init` leaves at its default, `migrations/`, whatever the
 * schema directory is. Migration package depth under it varies (`app/<pkg>`,
 * `<space>/<pkg>`, or a bare `<pkg>` in extension source repos), hence the
 * `**`. See `MIGRATIONS_GITATTRIBUTES_LINES` below.
 */
const ARTIFACT_FILENAMES: readonly string[] = ['contract.json', 'contract.d.ts'];

const ATTRIBUTE = 'linguist-generated';

/**
 * Full `.gitattributes` lines for the generated files under `migrations/`,
 * already anchored to the migrations root — unlike `ARTIFACT_FILENAMES`,
 * these are not combined with the schema-relative prefix.
 */
const MIGRATIONS_GITATTRIBUTES_LINES: readonly string[] = [
  `migrations/**/ops.json ${ATTRIBUTE}`,
  `migrations/**/ops.source.json ${ATTRIBUTE}`,
  `migrations/**/migration.json ${ATTRIBUTE}`,
  `migrations/snapshots/**/contract.json ${ATTRIBUTE}`,
  `migrations/snapshots/**/contract.d.ts ${ATTRIBUTE}`,
];

/**
 * Computes the `.gitattributes` lines this scaffold expects to own. Each
 * line has the shape `<path> linguist-generated`.
 */
export function requiredGitattributesLines(schemaDir: string): readonly string[] {
  const dir = schemaDir === '.' ? '' : schemaDir.replace(/\/+$/, '');
  const prefix = dir === '' ? '' : `${dir}/`;
  return [
    ...ARTIFACT_FILENAMES.map((file) => `${prefix}${file} ${ATTRIBUTE}`),
    ...MIGRATIONS_GITATTRIBUTES_LINES,
  ];
}

/**
 * Idempotent `.gitattributes` merge (FR3.4 / FR9.3). Returns the new file
 * content given the existing content (or `undefined` if the file does
 * not yet exist).
 *
 * Equivalence is exact-line: a user-customised line like
 * `prisma/*.json linguist-generated` is *not* recognised as covering
 * `DEFAULT_CONTRACT_SOURCE_DIR/contract.json linguist-generated`. We accept that
 * over-specification — preserving the user's broad pattern *and*
 * appending the narrow one — because the narrow lines are what the
 * acceptance criteria pin (FR3.4 AC).
 *
 * Returns `null` when no changes are required (file already contains
 * every required entry).
 */
export function mergeGitattributes(
  existing: string | undefined,
  required: readonly string[],
): string | null {
  if (existing === undefined) {
    return `${required.join('\n')}\n`;
  }

  const presentLines = new Set(
    existing
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#')),
  );

  const missing = required.filter((line) => !presentLines.has(line));
  if (missing.length === 0) {
    return null;
  }

  // Mirrors `mergeGitignore`: a zero-byte existing file would otherwise
  // gain a leading blank line, because `''.endsWith('\n')` is false. The
  // empty-file case is uncommon (most projects either don't have a
  // `.gitattributes` or have one with content), but symmetric handling
  // keeps the two mergers' invariants identical.
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  return `${existing}${separator}${missing.join('\n')}\n`;
}
