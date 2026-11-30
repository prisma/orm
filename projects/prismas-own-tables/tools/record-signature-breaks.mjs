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
  'the contract marker is now called the contract signature, matching the table `prisma.signatures` and the command `db sign`';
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
  return [...names, ...codes, ...marker];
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
    return `The path is renamed because ${WHY}; import \`${pkg}${now.slice(1)}\`, which publishes the same module${renamed.length > 0 ? `, with ${list(renamed)}` : ''}.`;
  }
  if (Object.hasOwn(removedFactories, record.export))
    return `\`${record.export}\` is removed with its code \`${removedFactories[record.export]}\`, which no command raised; there is no replacement.`;
  if (Object.hasOwn(table.identifiers, record.export))
    return `\`${record.export}\` is renamed \`${table.identifiers[record.export]}\` because ${WHY}.`;
  const renamed = renamesIn([...oldLines(pkg, record.path, record.export), message]);
  if (renamed.length === 0) {
    console.error(
      `${pkg} ${record.path} ${record.export}: no renamed name found in its lines; write its reason by hand`,
    );
    process.exit(1);
  }
  return `${capitalised(WHY)}: ${list(renamed)}.`;
}

function renameSentence(pkg, record, message) {
  if (
    record.reason.includes(' removed with its code ') ||
    record.reason.includes(' is renamed `') ||
    record.reason.includes('contract signature')
  )
    return undefined;
  if (Object.hasOwn(removedFactories, record.export))
    return `It is now removed with its code \`${removedFactories[record.export]}\`, which no command raised.`;
  if (Object.hasOwn(table.identifiers, record.export))
    return `It is now renamed \`${table.identifiers[record.export]}\`, because ${WHY}.`;
  const renamed = renamesIn([...oldLines(pkg, record.path, record.export), message]);
  if (renamed.length === 0) return undefined;
  return `${capitalised(WHY)}: ${list(renamed)}.`;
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
      const sentence = renameSentence(pkg, known, message);
      if (sentence !== undefined && !known.reason.includes(sentence)) {
        known.reason = `${known.reason} ${sentence}`;
        extended.push(`${pkg} ${record.path} ${record.export} ${record.test}`);
      }
      continue;
    }
    const fresh = { ...record, reason: newReason(pkg, record, message) };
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
    for (const name of Object.keys(table.identifiers))
      if (lines.some((line) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(line)))
        names.push(name);
  }
  const described = names
    .filter((name) => !record.reason.includes(`\`${name}\``))
    .map((name) =>
      Object.hasOwn(removedFactories, name)
        ? `\`${name}\` is removed`
        : `\`${name}\` is \`${table.identifiers[name]}\``,
    );
  if (described.length === 0 && old === undefined) continue;
  if (described.length > 0)
    record.reason = `${record.reason} Because ${WHY}, that module also renames names: ${list(described)}.`;
  writeFileSync(file, `${JSON.stringify(records, null, 2)}\n`);
  facadeEdits.push(`${pkg} ${path}`);
}
console.log(`edited ${facadeEdits.length} facade records`);
for (const e of facadeEdits) console.log(`  ${e}`);
