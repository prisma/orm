#!/usr/bin/env node
/**
 * Writes the api-breaks.json records for the rename of the contract marker to the contract
 * signature, from an `api:compat` log. Run fix-fingerprints.py on the same log first.
 *
 * Usage: node projects/prismas-own-tables/tools/record-signature-breaks.mjs <api-compat log> <base rev>
 *
 * `<base rev>` is a commit before the rename, whose api.txt files say which old names each export
 * used. A new record's reason lists each renamed name and error code the export's lines held. An
 * existing record whose export was itself renamed or removed gets a sentence saying so. Running it
 * twice adds nothing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportOfLine } from '../../../scripts/public-api/api-lines.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(readFileSync(join(here, 'rename-marker-to-signature.json'), 'utf8'));
const [logFile, base] = process.argv.slice(2);

const WHY =
  'the contract marker is now called the contract signature, after the command that writes it, `db sign`';
const OUTCOME_RENAMES = { SpaceSignature: 'SpaceSignOutcome' };
const OUTCOME_WHY =
  'the outcome of signing a space is no longer named like the signature it writes';
/** Names with no "marker" in them, renamed to say the code they hold. */
const CODE_NAMES = {
  errorHashMismatch: 'errorSignatureMismatch',
  VERIFY_CODE_HASH_MISMATCH: 'VERIFY_CODE_SIGNATURE_MISMATCH',
};
const CODE_NAMES_WHY =
  'its name now says the code it holds, `CONTRACT.SIGNATURE_MISMATCH` (which was `CONTRACT.MARKER_MISMATCH`)';
/** Why the codes renamed by a later decision did not only swap the word. */
const DECIDED_CODE_WHY = new Map([
  [
    'MIGRATION.MARKER_MISMATCH',
    '`MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` reported one condition from two commands, a signature outside the migration graph, so both are now `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.',
  ],
  [
    'MIGRATION.MARKER_NOT_IN_HISTORY',
    '`MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` reported one condition from two commands, a signature outside the migration graph, so both are now `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.',
  ],
  [
    'MIGRATION.MARKER_CAS_FAILURE',
    "`MIGRATION.CONCURRENT_CHANGE` names what happened, another process changing the signature or the database's policies, not the mechanism.",
  ],
]);
const newNameOf = (name) => table.identifiers[name] ?? OUTCOME_RENAMES[name] ?? CODE_NAMES[name];
const removedFactories = {
  errorMarkerRequired: 'CONTRACT.MARKER_REQUIRED',
  errorFamilyReadMarkerSqlRequired: 'CONFIG.FAMILY_READ_MARKER_REQUIRED',
};
const fileRenames = Object.fromEntries(
  Object.entries(table.fileRenames).map(([from, to]) => [
    from.split('/').pop().replace(/\.ts$/, ''),
    to.split('/').pop().replace(/\.ts$/, ''),
  ]),
);

function recordsByPackage(log) {
  const byPackage = new Map();
  let current;
  let message = '';
  for (const line of log.split('\n')) {
    const header = /^(@prisma\/[\w-]+): \d+ exports/.exec(line);
    if (header) current = header[1];
    if (/^\s+break\s/.test(line)) message = line;
    const printed = /to record it: (\{.*\})$/.exec(line);
    if (printed && current !== undefined) {
      if (!byPackage.has(current)) byPackage.set(current, []);
      byPackage.get(current).push({ record: JSON.parse(printed[1]), message });
    }
  }
  return byPackage;
}

function oldLines(pkg, path, name) {
  const text = execFileSync('git', ['show', `${base}:packages/9-public/${pkg}/api.txt`], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  return text.split('\n').filter((line) => {
    if (line === '' || line.startsWith('#')) return false;
    const owner = exportOfLine(line);
    return owner.subpath === path && owner.name === name;
  });
}

const capitalised = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

const list = (items) =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

function renamesIn(lines) {
  const text = lines.join('\n');
  const names = Object.entries(table.identifiers)
    .filter(([from]) => new RegExp(`(?<![\\w$])${from}(?![\\w$])`).test(text))
    .map(([from, to]) => `\`${from}\` is \`${to}\``);
  const codes = Object.entries(table.errorCodes)
    .filter(([from]) => text.includes(`"${from}"`) || text.includes(`'${from}'`))
    .map(([from, to]) => `\`${from}\` is \`${to}\``);
  const marker = /property marker\??:/.test(text) ? ['the property `marker` is `signature`'] : [];
  const strings = Object.entries(table.strings)
    .filter(([from]) => text.includes(`'${from}'`) || text.includes(`"${from}"`))
    .map(([from, to]) => `\`'${from}'\` is \`'${to}'\``);
  return [...names, ...codes, ...marker, ...strings];
}

function outcomeRenamesIn(lines) {
  const text = lines.join('\n');
  return Object.entries(OUTCOME_RENAMES)
    .filter(([from]) => new RegExp(`(?<![\\w$])${from}(?![\\w$])`).test(text))
    .map(([from, to]) => `\`${from}\` is \`${to}\``);
}

const apiCache = new Map();
function oldApi(pkg) {
  if (!apiCache.has(pkg))
    apiCache.set(
      pkg,
      execFileSync('git', ['show', `${base}:packages/9-public/${pkg}/api.txt`], {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      })
        .split('\n')
        .filter((line) => line !== '' && !line.startsWith('#')),
    );
  return apiCache.get(pkg);
}

/** The types an export's lines use, from its package, whose own lines held a renamed name. */
function renamesThrough(pkg, lines, self) {
  const usedBy = (text) => new Set(text.match(/(?<![\w$.])[A-Z][A-Za-z0-9]+/g) ?? []);
  const through = [];
  const renamed = new Set();
  const seen = new Set([self]);
  let frontier = [...usedBy(lines.join('\n'))];
  for (let depth = 0; depth < 5 && frontier.length > 0; depth++) {
    const next = [];
    for (const type of frontier) {
      if (seen.has(type)) continue;
      seen.add(type);
      const own = oldApi(pkg).filter((line) => exportOfLine(line).name === type);
      if (own.length === 0) continue;
      const found = [...renamesIn(own), ...outcomeRenamesIn(own)];
      if (found.length > 0) {
        const now = newNameOf(type) ?? type;
        if (!through.includes(`\`${now}\``)) through.push(`\`${now}\``);
        for (const item of found) renamed.add(item);
      }
      next.push(...usedBy(own.join('\n')));
    }
    frontier = next;
  }
  return { through: through.slice(0, 6), renamed: [...renamed] };
}

/** What changed for a user of the export, as sentences. */
function changeSentences(pkg, path, name, message) {
  const lines = [...oldLines(pkg, path, name), message];
  const sentences = [];
  const direct = renamesIn(lines);
  if (direct.length > 0) sentences.push(`${capitalised(WHY)}: ${list(direct)}.`);
  const outcome = outcomeRenamesIn(lines);
  if (outcome.length > 0) sentences.push(`${capitalised(OUTCOME_WHY)}: ${list(outcome)}.`);
  const decided = [...DECIDED_CODE_WHY.entries()]
    .filter(([code]) => lines.some((line) => line.includes(code)))
    .map(([, why]) => why);
  for (const why of new Set(decided)) sentences.push(why);
  const { through, renamed } = renamesThrough(pkg, oldLines(pkg, path, name), name);
  const fresh = renamed.filter((item) => !direct.includes(item) && !outcome.includes(item));
  if (fresh.length > 0)
    sentences.push(`It uses ${list(through)}, which changed because ${WHY}: ${list(fresh)}.`);
  if (
    lines.some((line) =>
      line.includes('databaseConfigLocation = "the application space\'s marker in '),
    )
  )
    sentences.push(
      'Its `databaseConfigLocation`, which messages quote, now reads "the application space\'s contract signature in …" where it read "the application space\'s marker in …".',
    );
  return sentences.join(' ');
}

function newReason(pkg, record, message) {
  if (record.test === 'path') {
    const stem = record.path.split('/').pop();
    const now = `${record.path.slice(0, -stem.length)}${fileRenames[stem] ?? stem}`;
    const lines = execFileSync('git', ['show', `${base}:packages/9-public/${pkg}/api.txt`], {
      encoding: 'utf8',
      maxBuffer: 1 << 26,
    })
      .split('\n')
      .filter((line) => line.startsWith(`${record.path}: `));
    const renamed = renamesIn(lines);
    return `The path is renamed because ${WHY}; import \`${pkg}${now.slice(1)}\`, which publishes the same module${renamed.length > 0 ? `, where ${list(renamed)}` : ''}.`;
  }
  if (Object.hasOwn(removedFactories, record.export))
    return `\`${record.export}\` is removed with its code \`${removedFactories[record.export]}\`, which no command raised; there is no replacement.`;
  if (Object.hasOwn(table.identifiers, record.export))
    return `\`${record.export}\` is renamed \`${table.identifiers[record.export]}\` because ${WHY}.`;
  if (Object.hasOwn(CODE_NAMES, record.export))
    return `\`${record.export}\` is renamed \`${CODE_NAMES[record.export]}\` because ${CODE_NAMES_WHY}.`;
  const said = changeSentences(pkg, record.path, record.export, message);
  if (said === '') {
    console.error(
      `${pkg} ${record.path} ${record.export}: no renamed name found in its lines; write its reason by hand`,
    );
    process.exit(1);
  }
  return said;
}

function renameSentence(pkg, record, message) {
  if (
    record.reason.includes(' removed with its code ') ||
    record.reason.includes(' is renamed `') ||
    record.reason.includes('contract signature') ||
    record.reason.includes(OUTCOME_WHY)
  )
    return undefined;
  if (Object.hasOwn(removedFactories, record.export))
    return `It is now removed with its code \`${removedFactories[record.export]}\`, which no command raised.`;
  if (Object.hasOwn(table.identifiers, record.export))
    return `It is now renamed \`${table.identifiers[record.export]}\`, because ${WHY}.`;
  if (Object.hasOwn(CODE_NAMES, record.export))
    return `It is now renamed \`${CODE_NAMES[record.export]}\`, because ${CODE_NAMES_WHY}.`;
  const said = changeSentences(pkg, record.path, record.export, message);
  return said === '' ? undefined : said;
}

/** Reasons whose earlier wording the rename makes false, rewritten before names are updated. */
const REWORDED = [
  [
    'the shared SQL-family type for a marker read',
    'the shared SQL-family type for a signature read',
  ],
  [
    'The shared SQL-family type for a marker read',
    'The shared SQL-family type for a signature read',
  ],
  ['returns, in place of a marker.', 'returns, in place of a contract signature.'],
  ["config in place of a marker's", "config in place of a signature's"],
  ["in the application space's marker", "in the application space's contract signature"],
  ["the application space's marker,", "the application space's contract signature,"],
  ['marker reads carry no policies', 'signature reads carry no policies'],
  ['apart from the markers', 'apart from the signatures'],
  [
    ", and the class gains the method `readSignatureDiscriminated`, which reads a space's row of `prisma.signatures` (prisma/orm#31234)",
    ' (prisma/orm#31234)',
  ],
  [
    '; `readMarker` and `readAllMarkers` no longer read `prisma.config`, and `readSignatureDiscriminated`, which had become the same read as `readMarkerDiscriminated`, is gone.',
    "; reading a space's signature no longer reads `prisma.config`.",
  ],
];

const PROTECTED_MENTION = /^( is renamed| is `| is now| now publishes|, which it now publishes)/;
/** An existing reason, with each current name that the rename changed given its new name. */
function currentNames(reason) {
  let out = reason;
  for (const [from, to] of [
    ...Object.entries(table.identifiers),
    ...Object.entries(OUTCOME_RENAMES),
    ...Object.entries(CODE_NAMES),
  ]) {
    out = out.replace(
      new RegExp(`(\`?)(?<![\\w$])${from}(?![\\w$])(\`?)`, 'g'),
      (m, open, close, at, whole) => {
        const after = whole.slice(at + m.length);
        const before = whole.slice(0, at);
        if (PROTECTED_MENTION.test(after) || /(renamed from|except|as) $/.test(before)) return m;
        return `${open}${to}${close}`;
      },
    );
  }
  return out;
}

const OPTION_WHY =
  'The client option `verifyMarker` is `verifyContractSignature` and its type `VerifyMarkerOption` is `VerifyContractSignatureOption`; not `verifySignature`, because beside options such as `jwtSecret` that would read as checking a cryptographic signature.';

/** The sentence about the client option, for a record whose export used it. */
function optionSentence(pkg, record, message) {
  if (record.reason.includes('verifyContractSignature')) return undefined;
  const text = [...oldLines(pkg, record.path, record.export), message].join('\n');
  return /(?<![\w$])(?:verifyMarker|VerifyMarkerOption)(?![\w$])/.test(text) ||
    record.export === 'VerifyMarkerOption'
    ? OPTION_WHY
    : undefined;
}

const added = [];
const extended = [];
for (const [pkg, records] of recordsByPackage(readFileSync(logFile, 'utf8'))) {
  const file = `packages/9-public/${pkg}/api-breaks.json`;
  const existing = JSON.parse(readFileSync(file, 'utf8'));
  const index = new Map(existing.map((r) => [`${r.path}\0${r.export}\0${r.test}`, r]));
  for (const { record, message } of records) {
    const known = index.get(`${record.path}\0${record.export}\0${record.test}`);
    if (known !== undefined) {
      const option = optionSentence(pkg, known, message);
      if (option !== undefined) known.reason = `${known.reason} ${option}`;
      const sentence = renameSentence(pkg, known, message);
      for (const [from, to] of REWORDED) known.reason = known.reason.split(from).join(to);
      known.reason = currentNames(known.reason);
      if (sentence !== undefined && !known.reason.includes(sentence)) {
        known.reason = `${known.reason} ${sentence}`;
        extended.push(`${pkg} ${record.path} ${record.export} ${record.test}`);
      }
      continue;
    }
    const fresh = { ...record, reason: newReason(pkg, record, message) };
    const option = optionSentence(pkg, fresh, message);
    if (option !== undefined) fresh.reason = `${fresh.reason} ${option}`;
    existing.push(fresh);
    index.set(`${record.path}\0${record.export}\0${record.test}`, fresh);
    added.push(`${pkg} ${record.path} ${record.export} ${record.test}`);
  }
  writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`);
}
console.log(`added ${added.length} records`);
for (const a of added) console.log(`  ${a}`);
console.log(`extended ${extended.length} reasons`);
for (const e of extended) console.log(`  ${e}`);

// A facade's record for a path it stopped forwarding says the platform path "publishes the same
// module", so `api:break-reasons` wants it to name each name that module lost; name them with
// their new names, and point a record at a renamed path to its new one.
function facadeProblems() {
  try {
    execFileSync('node', ['scripts/public-api/break-reasons.mjs'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return [];
  } catch (error) {
    return `${error.stdout}${error.stderr}`.split('\n').filter((line) => line.includes(': '));
  }
}

const lostByRecord = new Map();
const movedPaths = new Map();
for (const line of facadeProblems()) {
  const lost =
    /^(@prisma\/[\w-]+): (\S+) \*: \S+ no longer exports (\S+), which the reason does not name$/.exec(
      line,
    );
  if (lost) {
    const key = `${lost[1]}\0${lost[2]}`;
    if (!lostByRecord.has(key)) lostByRecord.set(key, []);
    lostByRecord.get(key).push(lost[3]);
    continue;
  }
  const unsaid = /^(@prisma\/[\w-]+): (\S+) \*: does not say \S+ renamed a name to (\S+)$/.exec(
    line,
  );
  if (unsaid) {
    const old = [
      ...Object.keys(table.identifiers),
      ...Object.keys(OUTCOME_RENAMES),
      ...Object.keys(CODE_NAMES),
    ].find((name) => newNameOf(name) === unsaid[3]);
    if (old !== undefined) {
      const key = `${unsaid[1]}\0${unsaid[2]}`;
      if (!lostByRecord.has(key)) lostByRecord.set(key, []);
      lostByRecord.get(key).push(old);
    }
    continue;
  }
  const moved = /^(@prisma\/[\w-]+): (\S+) \*: names (\S+), which is not published$/.exec(line);
  if (moved) movedPaths.set(`${moved[1]}\0${moved[2]}`, moved[3]);
}
const facadeEdits = [];
for (const key of new Set([...lostByRecord.keys(), ...movedPaths.keys()])) {
  const [pkg, path] = key.split('\0');
  const file = `packages/9-public/${pkg}/api-breaks.json`;
  const records = JSON.parse(readFileSync(file, 'utf8'));
  const record = records.find((r) => r.path === path && r.export === '*' && r.test === 'path');
  if (record === undefined) continue;
  const old = movedPaths.get(key);
  const names = lostByRecord.get(key) ?? [];
  if (old !== undefined) {
    const stem = old.split('/').pop();
    const now = old.replace(new RegExp(`${stem}$`), fileRenames[stem] ?? stem);
    record.reason = record.reason.replace(`\`${old}\``, `\`${now}\``);
    const lines = execFileSync(
      'git',
      ['show', `${base}:packages/9-public/${old.split('/').slice(0, 2).join('/')}/api.txt`],
      {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      },
    )
      .split('\n')
      .filter((line) => line.startsWith(`./${old.split('/').slice(2).join('/')}: `));
    for (const name of [...Object.keys(table.identifiers), ...Object.keys(CODE_NAMES)])
      if (lines.some((line) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(line)))
        names.push(name);
  }
  const described = names
    .filter((name) => !record.reason.includes(`\`${name}\``))
    .map((name) =>
      Object.hasOwn(removedFactories, name)
        ? `\`${name}\` is removed`
        : `\`${name}\` is \`${newNameOf(name)}\``,
    );
  if (described.length === 0 && old === undefined) continue;
  if (described.length > 0)
    record.reason = `${record.reason} Because ${WHY}, that module also renames names: ${list(described)}.`;
  writeFileSync(file, `${JSON.stringify(records, null, 2)}\n`);
  facadeEdits.push(`${pkg} ${path}`);
}
console.log(`edited ${facadeEdits.length} facade records`);
for (const e of facadeEdits) console.log(`  ${e}`);

// Earlier wording the rename made false, in every package's records, the facades' included.
for (const file of execFileSync(
  'git',
  ['ls-files', 'packages/9-public/@prisma/*/api-breaks.json'],
  {
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter(Boolean)) {
  const records = JSON.parse(readFileSync(file, 'utf8'));
  for (const record of records)
    for (const [from, to] of REWORDED) record.reason = record.reason.split(from).join(to);
  writeFileSync(file, `${JSON.stringify(records, null, 2)}\n`);
}

// The records of renamed and removed error codes say why with the same words as the break records.
const codesFile = 'packages/9-public/removed-error-codes.json';
const codes = JSON.parse(readFileSync(codesFile, 'utf8'));
const DECIDED_CODES = new Set([
  'MIGRATION.MARKER_MISMATCH',
  'MIGRATION.MARKER_NOT_IN_HISTORY',
  'MIGRATION.MARKER_CAS_FAILURE',
]);
for (const record of codes)
  if (record.replacedBy !== null && !DECIDED_CODES.has(record.code))
    record.reason = `${capitalised(WHY)}, so its code says signature.`;
writeFileSync(codesFile, `${JSON.stringify(codes, null, 2)}\n`);

// A sentence built from a name the table does not hold says "undefined"; stop rather than write it.
for (const file of [
  ...new Set(
    [...recordsByPackage(readFileSync(logFile, 'utf8')).keys()].map(
      (pkg) => `packages/9-public/${pkg}/api-breaks.json`,
    ),
  ),
  ...facadeEdits.map((edit) => `packages/9-public/${edit.split(' ')[0]}/api-breaks.json`),
  codesFile,
])
  if (/ is `undefined`|`undefined` is /.test(readFileSync(file, 'utf8'))) {
    console.error(`${file}: a generated reason names undefined; a name is missing from the tables`);
    process.exit(1);
  }
