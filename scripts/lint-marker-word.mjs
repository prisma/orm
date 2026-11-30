#!/usr/bin/env node
/**
 * The contract marker is called the contract signature, and the old name does not come back.
 *
 * Before 8.0.0 the record of which contract a contract space was signed with was renamed from
 * "marker" to "signature", so a user, a tool and an extension author meet one word for one thing.
 * After 8.0.0 no published name can change, so a published name that brings the old word back
 * would stay for all of Prisma 8.
 *
 * "Marker" is an ordinary word with other meanings in this repository (the config's version
 * marker, PSL syntax, type brands, row-level security, `ts_headline`), so the check does not ban
 * the word. It makes two narrower checks:
 *
 * - Published names: no name in an `api.txt`, error code, CLI flag or mode, or key of the CLI's
 *   `--json` schemas contains "marker", apart from the few names listed below, each with its
 *   reason. A listed name that no longer occurs fails too, so the list shrinks with its reasons.
 * - Words: no source or live doc uses a phrase only the old meaning used ("contract marker",
 *   "marker row", "verify the marker", an old published name), outside the records of history.
 *
 * Exit codes:
 *   0 — nothing found
 *   1 — at least one finding, named by file and line
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractCodes } from './list-error-codes.mjs';

/** Published names that contain the word in another sense, each with why. */
export const PUBLISHED_ALLOWED = new Map([
  ['MARKER_TABLE_NAME', 'names the table SQLite and MySQL store signatures in, `_prisma_marker`'],
  ['_prisma_marker', 'the name of the table SQLite and MySQL store signatures in'],
  ['OptionalMarker', 'PSL syntax: the `?` that marks a field optional'],
  ['RowReturningStatementMarker', 'a type brand'],
  ['SubqueryMarker', 'a type brand'],
  ['SQL_EXPRESSION_MARKER', 'a type brand'],
  ['errorConfigVersionMarkerMissing', "the config's version marker"],
  ['CONFIG.VERSION_MARKER_MISSING', "the config's version marker"],
]);

const MARKER_TOKEN = /[A-Za-z0-9_$.-]*marker[A-Za-z0-9_$-]*/gi;

const tokens = (text) =>
  [...text.matchAll(MARKER_TOKEN)].map((match) => match[0].replace(/^[.-]+|[.-]+$/g, ''));

const CLI_SOURCE = 'packages/1-framework/3-tooling/cli/src/';
const JSON_SCHEMAS = 'packages/1-framework/3-tooling/cli/src/commands/json/schemas.ts';

/** Each published name that contains the word, with where it is published. */
export function publishedNames(root, files, codes = extractCodes(root)) {
  const found = [];
  for (const file of files.filter((path) =>
    /^packages\/9-public\/@prisma\/[^/]+\/api\.txt$/.test(path),
  ))
    readFileSync(join(root, file), 'utf-8')
      .split('\n')
      .forEach((line, index) => {
        for (const name of tokens(line)) found.push({ name, file, line: index + 1 });
      });
  for (const { code, files: where } of codes)
    if (/marker/i.test(code)) found.push({ name: code, file: where[0], line: 0 });
  for (const file of files.filter((path) => path.startsWith(CLI_SOURCE) && path.endsWith('.ts'))) {
    readFileSync(join(root, file), 'utf-8')
      .split('\n')
      .forEach((line, index) => {
        const flags = [...line.matchAll(/(\w*marker\w*)\s*:\s*flag\./gi)].map((match) => match[1]);
        const modes = [...line.matchAll(/(['"`])(-*[a-z]+(?:-[a-z]+)*)\1/g)]
          .map((match) => match[2])
          .filter((value) => /marker/i.test(value) && value.includes('-'));
        const keys = file === JSON_SCHEMAS ? tokens(line) : [];
        for (const name of [...flags, ...modes, ...keys])
          found.push({ name, file, line: index + 1 });
      });
  }
  return found;
}

/** Published names that are not allowed, and allowed names no longer published. */
export function publishedFindings(found, allowed = PUBLISHED_ALLOWED) {
  const violations = found
    .filter(({ name }) => !allowed.has(name))
    .map(({ name, file, line }) => ({ file, line, text: `published name ${name}` }));
  const seen = new Set(found.map(({ name }) => name));
  const stale = [...allowed.keys()]
    .filter((name) => !seen.has(name))
    .map((name) => ({
      file: 'scripts/lint-marker-word.mjs',
      line: 0,
      text: `allowed name ${name} is no longer published: remove it from PUBLISHED_ALLOWED`,
    }));
  return [...violations, ...stale];
}

/**
 * Every name the rename replaced: the old compound names, error codes and string values, and the
 * names a later review renamed again. Generated from the rename table, so a name that comes back
 * fails the check whatever it is: a published name, a `--json` key, a `meta` field or a value.
 */
const NAMES = JSON.parse(
  readFileSync(new URL('./lint-marker-word.old-names.json', import.meta.url), 'utf-8'),
);
export const OLD_NAMES = NAMES.oldNames;

/** Names that existed only between two commits of the rename and were never released: no guide, not even an upgrade guide, may name them. */
export const NEVER_RELEASED = NAMES.neverReleased;

const wholeWord = (names) =>
  new RegExp(
    `(?<![\\w$])(?:${[...names]
      .sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|')})(?![\\w$])`,
  );
const OLD_NAME = wholeWord(OLD_NAMES);
const NEVER_RELEASED_NAME = wholeWord(NEVER_RELEASED);

/** Phrases only the old meaning used: the words the rename replaced, and the two readings of the new word it must not take ("migration signature", "contract-space signature"). */
export const OLD_PHRASES = [
  /\bcontract[- ]markers?\b/i,
  /\bdatabase(?:'s)? markers?\b/i,
  /\blive (?:database )?markers?\b/i,
  /\b(?:app|application|extension|per)[- ]space markers?\b/i,
  /\bspace's markers?\b/i,
  /\borphan markers?\b/i,
  /\bsigning markers?\b/i,
  /(?<!candidate's |candidates' |-)\bmarker (?:rows?|hash(?:es)?|reads?|writes?|lock|check|verification|drift|mismatch|ledger|and (?:the )?ledger|record|location)\b/i,
  /\bdatabase (?:has|had) no (?:contract )?markers?\b/i,
  /\b(?:sign|signs|signed|verify|verifies|verified|read|reads|write|writes|update|updates|updated|advance|advances|stale|missing|overwrite|overwrites) the markers?\b/i,
  /\bthe markers?'s?\b(?= (?:hash|row|storage|profile|invariants))/i,
  /--marker-only\b|\bmarker-only\b/,
  /\bmigration signatures?\b|\bcontract-space signatures?\b/i,
  /\b(?:CONTRACT|MIGRATION)\.MARKER_[A-Z_]+/,
  OLD_NAME,
];

/** A line that names the rename itself, as the glossary, the error reference and its upgrade guide do once. */
const NAMES_THE_RENAME =
  /Formerly \*marker\*|Renamed from `(?:CONTRACT|MIGRATION)\.MARKER_[A-Z_]+`|contract marker is now (?:called )?the contract signature|called this record the contract marker/;

/** Records of history and of the old names on purpose: release notes, released guides, project records, the upgrade scripts' tests and fixtures, the CLI recordings until regenerated, and the API records. */
const HISTORY = [
  /^(CHANGELOG\.md|docs\/releases\/|upgrade-instructions\/releases\/|skills\/prisma-8\/upgrading\/|projects\/|drive\/)/,
  /^test\/integration\/test\/upgrade-instructions\//,
  /^packages\/1-framework\/3-tooling\/cli\/recordings\/(ascii|svgs)\//,
  /^packages\/9-public\/(@prisma\/[^/]+\/(api-breaks\.json|api\.txt)|removed-error-codes\.json)$/,
  /^upgrade-instructions\/pending\/[^/]+\/[^/]+\/scripts\//,
  /^scripts\/lint-marker-word(\.test\.mjs|\.mjs|\.old-names\.json)$/,
];

const PENDING_GUIDE = /^upgrade-instructions\/pending\/[^/]+\/[^/]+\/instructions\.md$/;

/** The lines the word check reads: in a pending upgrade guide, code blocks, backtick spans and detection patterns name old names on purpose and are left out. */
function checkedLines(relPath, content) {
  const lines = content.split('\n');
  if (!PENDING_GUIDE.test(relPath)) return lines;
  let inCode = false;
  return lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      return '';
    }
    if (inCode || /^\s+- ['"]/.test(line)) return '';
    return line.replace(/`[^`]*`/g, '``');
  });
}

/**
 * Lines that use a banned phrase or name in another sense, each keyed by its file and the text on
 * the line, with why. An entry that no longer matches a line fails the check, so the list shrinks
 * when its reason goes away.
 */
export const PHRASES_ALLOWED = [
  {
    file: 'packages/3-targets/postgres/2-adapter/test/migrations/prisma-tables-space.integration.test.ts',
    text: 'insertMarker',
    why: "statements for the release candidates' table prisma_contract.marker, which keeps its name",
  },
];

/** Each line of one file that uses a phrase or a name of the old meaning, apart from the allowed lines; `used` collects the allowances that matched. */
export function violationsIn(relPath, content, allowed = PHRASES_ALLOWED, used = new Set()) {
  if (HISTORY.some((pattern) => pattern.test(relPath))) return [];
  if (!/marker|signature|mismatch/i.test(content)) return [];
  const violations = [];
  const original = content.split('\n');
  checkedLines(relPath, content).forEach((text, index) => {
    const line = original[index] ?? '';
    if (NAMES_THE_RENAME.test(line) && !NEVER_RELEASED_NAME.test(line)) return;
    if (!OLD_PHRASES.some((phrase) => phrase.test(text)) && !NEVER_RELEASED_NAME.test(line)) return;
    const allowance = allowed.find((entry) => entry.file === relPath && line.includes(entry.text));
    if (allowance !== undefined) {
      used.add(allowance);
      return;
    }
    violations.push({ file: relPath, line: index + 1, text: line.trim() });
  });
  return violations;
}

/** An allowance that matched no line. */
export function unusedAllowances(allowed, used) {
  return allowed
    .filter((entry) => !used.has(entry))
    .map((entry) => ({
      file: 'scripts/lint-marker-word.mjs',
      line: 0,
      text: `allowance for "${entry.text}" in ${entry.file} matches no line: remove it from PHRASES_ALLOWED`,
    }));
}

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

export function findViolations(scanDir, files = trackedFiles(scanDir)) {
  const violations = publishedFindings(publishedNames(scanDir, files));
  const used = new Set();
  for (const relPath of files) {
    let content;
    try {
      content = readFileSync(join(scanDir, relPath), 'utf-8');
    } catch {
      continue;
    }
    violations.push(...violationsIn(relPath, content, PHRASES_ALLOWED, used));
  }
  return [...violations, ...unusedAllowances(PHRASES_ALLOWED, used)];
}

export function main(scanDir = process.cwd()) {
  const violations = findViolations(scanDir);
  if (violations.length === 0) {
    console.log(
      'No published name or old phrase says "marker": the record is the contract signature.',
    );
    return 0;
  }
  console.error(`${violations.length} finding(s):\n`);
  for (const violation of violations.slice(0, 60))
    console.error(`  ${violation.file}:${violation.line}: ${violation.text.slice(0, 140)}`);
  if (violations.length > 60) console.error(`  … and ${violations.length - 60} more`);
  console.error(
    '\nThe record of which contract a space was signed with is the contract signature: write "contract signature" on first use and "signature" after, and name code after it. A published name may contain "marker" only in another sense, listed with its reason in PUBLISHED_ALLOWED. If a line uses one of these phrases or names in another sense, for example a map\'s "live markers", reword it, or add `{ file, text, why }` for that line to PHRASES_ALLOWED in scripts/lint-marker-word.mjs: `text` is part of the line, and `why` says what the word means there.',
  );
  return 1;
}

if (process.argv[1] === import.meta.filename) process.exit(main());
