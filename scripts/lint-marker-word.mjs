#!/usr/bin/env node
/**
 * The contract marker is called the contract signature, and the old word does not come back:
 * not in a published name, a message, a comment or a live doc.
 *
 * Before 8.0.0 the record of which contract a contract space was signed with was renamed from
 * "marker" to "signature", so a user, a tool and an extension author meet one word for one thing.
 * After 8.0.0 no published name can change, so a name that brings the old word back would stay
 * for all of Prisma 8. "Marker" still appears where it is a name stored in databases, a record of
 * what earlier releases shipped, or another meaning of the word; each allowance below says which,
 * and why.
 *
 * Exit codes:
 *   0 — no disallowed occurrence
 *   1 — at least one, named by file and line
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORD = /[A-Za-z0-9_$.-]*marker[A-Za-z0-9_$-]*/gi;

export function occurrences(line) {
  return [...line.matchAll(WORD)].map((match) => ({ at: match.index, token: match[0] }));
}

const pathIn = (patterns) => (relPath) => patterns.some((pattern) => pattern.test(relPath));

/**
 * The `verifyMarker` client option and the names built on it. Their public name is not settled
 * yet; the step that settles it removes this allowance.
 */
const TEMPORARY_VERIFY_MARKER = /verifyMarker|VerifyMarker|verify-marker/;

const STORED_TOKENS = [
  /_prisma_marker/,
  /prisma_marker_/,
  /contract\.marker/,
  /marker_(view|report)/,
  /count_markers|latest_marker|refuse_extension_marker/,
  /^(MARKER_TABLE_NAME|SQLITE_MARKER_TABLE|RELEASE_CANDIDATE_MARKER_TABLE|markerTable|markerColumns)$/,
  /^releaseCandidateMarker/,
  /RowSecurityHidesNoMarkerRow|moveMarkerRowSecurityCheck/,
  /^(createMarker|insertMarker)$/,
  /move-marker|check-columns\.marker|check-release-candidate-columns\.marker/,
];

const OTHER_MEANING_TOKENS = [
  /VERSION_MARKER_MISSING|ConfigVersionMarkerMissing|^engineMarker$|^PRISMA_8_MARKER$/,
  /^(OptionalMarker|stripDocCommentMarker|withoutMarker|markerAttribute|markerSpec|rlsMarker|contractWithRlsMarker)$/,
  /^(SubqueryMarker|RowReturningStatementMarker|SQL_EXPRESSION_MARKER|__preparedSlotMarker)$/,
  /^(collectionMethodsTestMarker|TodoMarker|checkMarker|auditMarker|instanceMarker|CircleMarker|cafeMarkers|TEXT_MARKER)$/,
  /stale-default-marker|ReviewFrameworkMarkers/,
];

/** Lines whose "marker" is another meaning: what the surrounding words say it is. */
const OTHER_MEANING_LINE =
  /version marker|config-format|\$prismaConfig|use prisma-8|phantom|\bbrand|enablement|\brls\b|\bRLS\b|row-level|ts_headline|StartSel|StopSel|headline|autoincrement|sequence-backed|glyph|include:alias|meta marker|comment marker|test\.fails|placeholder|structural marker|isInvariantError|async marker|`kind`|[Pp]lan markers?|QueryPlan|ExecutionPlan|optional markers|agent markers?|environment-variable|CI=true|`deprecated` marker|shared marker|undecided|type-only|Symbol|sentinel|mutator|capability markers|marker types|[Mm]arker gating|ModelArrayField|registry|::group::|explicit marker|codec|lane|kind marker|_elem_not_|primary-key and uniqueness|mode marker|constraint marker|marker field|version-marker|envelope|definePrismaConfig|unmarked|byte order|slot markers|result marker|marker attribute|type marker|Phase 4|marker\.test\.ts|New release entries|type-level/;

const ALLOWED = [
  {
    why: 'a record of what earlier releases shipped or of past work: release notes, the changelog, upgrade instructions and their scripts and fixtures (each names the old names it rewrites), the shipped upgrade guides, project records, the CLI recordings until the record-cli workflow regenerates them, and the API records that name each renamed export and error code by its old name',
    matches: pathIn([
      /^(CHANGELOG\.md|docs\/releases\/|upgrade-instructions\/releases\/|skills\/prisma-8\/upgrading\/|projects\/|drive\/)/,
      /^test\/integration\/test\/upgrade-instructions\//,
      /^packages\/1-framework\/3-tooling\/cli\/recordings\/(ascii|svgs)\//,
      /^packages\/9-public\/(@prisma\/[^/]+\/api-breaks\.json|removed-error-codes\.json)$/,
    ]),
  },
  {
    why: "a name stored in databases or read by earlier releases: the SQLite and MySQL table `_prisma_marker`, the lock names, the release candidates' PostgreSQL table `prisma_contract.marker`, the Prisma space's first migration and its op ids, and the code and tests that create, read or move that table",
    matches: (relPath, line, token) =>
      STORED_TOKENS.some((pattern) => pattern.test(token)) ||
      /prisma_contract|"prisma"\."marker"|prisma\.marker|`marker`|'marker'|release candidate/.test(
        line,
      ) ||
      pathIn([
        /^packages\/3-targets\/postgres\/1-target\/migrations\//,
        /prisma-tables-first-migration\.test\.ts$/,
        /^upgrade-instructions\/pending\/prisma-signatures-and-config\//,
        /prisma-tables-space\.integration\.test\.ts$/,
        /release-candidate-prisma-tables\.ts$/,
        /contract-free\/(columns|ddl)\.test\.ts$/,
        /ddl-create-table-lowering\.test\.ts$/,
      ])(relPath),
  },
  {
    why: 'another meaning of the word: the config and PSL version markers, PSL syntax, type brands, query-builder phantom types, the migration graph glyphs, `ts_headline` options, test fixtures named so, and the compatibility checker of this repository',
    matches: (relPath, line, token) =>
      OTHER_MEANING_TOKENS.some((pattern) => pattern.test(token)) ||
      OTHER_MEANING_LINE.test(line) ||
      pathIn([
        /^scripts\/public-api\//,
        /^packages\/1-framework\/2-authoring\/psl-(parser|printer)\//,
        /^packages\/1-framework\/3-tooling\/language-server\//,
        /^packages\/2-mongo-family\/5-query-builders\//,
        /^packages\/3-extensions\/sql-orm-client\/test\/(fixtures\/|collection-methods)/,
        /^test\/integration\/test\/sql-orm-client\/fixtures\//,
        /^examples\/prisma-8-postgis-demo\//,
        /rls|psl-policy-predicates|full-text-options|sql-expression|entities-namespace\.exemplar|relation-inference|enum-type\.test|sql-schema-ir-node\.test|node-without-temporal|stale-contract-default-existing-tables/,
        /ADR (013|025|030|129|162|200|201|204|206|229|234|236|243|244|247|249|250|258|268|269|308|322|336) /,
        /^docs\/(Telemetry|Public API Compatibility)\.md$/,
        /declaration-merging-registries|Mongo Pipeline Builder|framework-gaps|typescript-patterns/,
        /^\.agents\/rules\/config-validation-and-normalization\.mdc$/,
        /^skills\/prisma-8\/references\/feedback\.md$/,
        /^test\/integration\/test\/ports\//,
        /^\.github\/workflows\/scripts\/api-changes(\.test)?\.mjs$/,
        /execution\/(query-plan|runtime-middleware)\.ts$|query-ast\/src\/query-plan\.ts$|relational-core\/src\/(plan|sql-execution-plan)\.ts$/,
        /^packages\/1-framework\/3-tooling\/(cli-telemetry|config-loader)\//,
        /prisma7-detect\.ts$|config-types\.ts$|config-section-requirements\.test\.ts$|load-config\.test\.ts$|init-prisma7-detect\.test\.ts$/,
        /prepared\.test\.ts$|seeded-secret-codec\.ts$|sql-lexer\.ts$|contract-free\/checks\.ts$|core\/authoring\.ts$|infer-model-blocks\.ts$|query-operations\.test\.ts$|ewkb\.test\.ts$|naming\.test\.ts$|raw-(query|statement)\.test\.ts$/,
        /^scripts\/(check-publish-deps|publish-packages|regen-example-migrations|check-commit-signoff|migrate-migrations-layout|run-logged\.test|codemods\/platform-internal-names\.test)\.mjs$/,
        /^skills-contrib\//,
      ])(relPath),
  },
  {
    why: 'the `verifyMarker` client option and the names built on it, whose public name is not settled yet; temporary, removed by the step that renames the option',
    matches: (relPath, line, token) =>
      TEMPORARY_VERIFY_MARKER.test(token) || TEMPORARY_VERIFY_MARKER.test(line),
  },
  {
    why: 'the upgrade fragment for this rename, which names every old name it rewrites, and any other unreleased upgrade fragment or script naming an old name on purpose: a renamed or removed export, error code, flag, path or `--json` field that a project still holds and the fragment rewrites. Its prose says contract signature like any live doc',
    matches: (relPath, line, token) =>
      relPath.startsWith('upgrade-instructions/pending/contract-signature-names/') ||
      (relPath.startsWith('upgrade-instructions/pending/') &&
        (/^(?:[\w$]*(?:Marker|MARKER_)[\w$]*|marker[A-Z][\w$]*)$/.test(
          token.replace(/^[./-]+/, ''),
        ) ||
          /(?:^|[./-])marker-(?:lock|only)\b|--marker-only|^marker(?:Hash)?$/.test(token) ||
          /^(?:CONTRACT|MIGRATION|CONFIG)\.\w*MARKER_\w+$/.test(token.replace(/[^\w.]+$/, '')))),
  },
  {
    why: 'the error reference naming the code a code was renamed from, as it does for every renamed code',
    matches: (relPath, line) =>
      relPath === 'docs/reference/error-reference.md' &&
      /Renamed from `(CONTRACT|MIGRATION)\.MARKER_[A-Z_]+`\./.test(line),
  },
  {
    why: 'the glossary noting the former name once, and this check with its test',
    matches: (relPath, line, token) =>
      /^scripts\/lint-marker-word(\.test)?\.mjs$/.test(relPath) ||
      /marker-word/.test(token) ||
      (relPath === 'docs/glossary.md' && /Formerly \*marker\*/.test(line)),
  },
];

const SKIP_PATH = /(^|\/)(node_modules|dist|dist-tsc|dist-tsc-prod|coverage|\.turbo)\//;
const BINARY = /\.(png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot|pdf|zip|tgz|wasm)$/i;

export function trackedFiles(scanDir) {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: scanDir,
    encoding: 'utf-8',
    stdio: 'pipe',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
    .filter((relPath) => !SKIP_PATH.test(relPath) && !BINARY.test(relPath));
}

/** The allowance covering the occurrence `token` on `line` of `relPath`, or undefined. */
export function allowanceFor(relPath, line, token) {
  return ALLOWED.find((allowance) => allowance.matches(relPath, line, token));
}

/** Every disallowed occurrence in one file's text. */
export function violationsIn(relPath, content) {
  const violations = [];
  if (!/marker/i.test(content)) return violations;
  content.split('\n').forEach((line, index) => {
    for (const { at, token } of occurrences(line)) {
      if (allowanceFor(relPath, line, token) !== undefined) continue;
      violations.push({ file: relPath, line: index + 1, column: at + 1, text: line.trim() });
      return;
    }
  });
  return violations;
}

export function findViolations(scanDir, files = trackedFiles(scanDir)) {
  const violations = [];
  for (const relPath of files) {
    let content;
    try {
      content = readFileSync(join(scanDir, relPath), 'utf-8');
    } catch {
      continue;
    }
    violations.push(...violationsIn(relPath, content));
  }
  return violations;
}

export function main(scanDir = process.cwd()) {
  const violations = findViolations(scanDir);
  if (violations.length === 0) {
    console.log('No disallowed "marker": the record is the contract signature.');
    return 0;
  }
  console.error(`${violations.length} disallowed "marker" occurrence(s):\n`);
  for (const violation of violations.slice(0, 60)) {
    console.error(`  ${violation.file}:${violation.line}: ${violation.text.slice(0, 140)}`);
  }
  if (violations.length > 60) console.error(`  … and ${violations.length - 60} more`);
  console.error(
    '\nThe record of which contract a space was signed with is the contract signature: write "contract signature" on first use and "signature" after, and name code after it. "Marker" is allowed only where:\n',
  );
  for (const allowance of ALLOWED) console.error(`  - ${allowance.why}\n`);
  return 1;
}

if (process.argv[1] === import.meta.filename) process.exit(main());
