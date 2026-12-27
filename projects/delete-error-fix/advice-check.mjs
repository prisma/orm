#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { compareAdvice, shown } from './advice-check/compare.mjs';
import { filesAtCommit } from './advice-check/sources.mjs';

const HELP = `Usage: node projects/delete-error-fix/advice-check.mjs --before <commit> --after <commit> [--slice <name>] [--final]

Fails when an error of the old version advises something in \`fix\` that the new version no longer says. It reads both versions from Git and needs no build.

--slice <name>  The pull request that is checked. A sentence that it says in other words needs an entry in advice-moved/<name>.json, and every entry there must be needed.
--final         Also fails on any \`fix\` that is left on an error.

Without --slice, the entries of all files in advice-moved/ count, and each file is also checked between the two commits it names.

advice-moved/<name>.json:
{
  "before": "<commit>",
  "after": "<commit>",
  "moved": [{ "where": "<file>#<function>", "sentence": "<old sentence>", "now": "<new text>", "reason": "<why>" }]
}
"where" is optional: without it, the entry holds in every place that had the sentence. "now" can be a list of texts.`;

const { values: options } = parseArgs({
  options: {
    before: { type: 'string' },
    after: { type: 'string' },
    slice: { type: 'string' },
    final: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (options.help || options.before === undefined || options.after === undefined) {
  console.log(HELP);
  process.exit(options.help ? 0 : 2);
}

const here = import.meta.dirname;
const files = new Map();
function filesAt(commit) {
  if (!files.has(commit)) files.set(commit, filesAtCommit(commit, here));
  return files.get(commit);
}

function recordFiles() {
  const folder = join(here, 'advice-moved');
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      name: basename(name, '.json'),
      ...JSON.parse(readFileSync(join(folder, name), 'utf8')),
    }));
}

const problems = [];
const records = recordFiles().filter(
  ({ name }) => options.slice === undefined || name === options.slice,
);
const result = compareAdvice(
  filesAt(options.before),
  filesAt(options.after),
  records.flatMap(({ moved }) => moved),
  { final: options.final },
);
problems.push(...result.problems);

for (const { name, before, after, moved } of records) {
  const { used } =
    options.slice === undefined ? compareAdvice(filesAt(before), filesAt(after), moved) : result;
  for (const entry of moved) {
    if (!used.has(entry))
      problems.push(`advice-moved/${name}.json: this entry isn't needed: ${entry.sentence}`);
  }
}

const quoted = (texts) => texts.map((text) => `    + ${shown(text)}`).join('\n');
if (result.reworded.length > 0) {
  console.log(
    'Advice that is not word for word the same. Read each: matching words do not prove matching sense.\n',
  );
  for (const { line, was, sentence, now, reason } of result.reworded) {
    console.log(
      `  ${was} -> ${line}\n    - ${shown(sentence)}\n${quoted(now)}${reason === undefined ? '' : `\n    recorded: ${reason}`}\n`,
    );
  }
}
if (result.missing.length > 0) {
  console.log('Advice that the new version does not say:\n');
  for (const { line, where, sentence, errors, found, nearest } of result.missing) {
    const count = errors > 1 ? ` (in ${found} of ${errors} errors there)` : '';
    console.log(`  ${line}${count}\n    - ${shown(sentence)}`);
    if (nearest !== undefined) {
      console.log(
        `    nearest: ${nearest.line}, without: ${nearest.words.map(shown).join(' ')}\n${quoted(nearest.pieces)}`,
      );
    }
    console.log(`    where: ${where}\n`);
  }
}
for (const problem of problems) console.log(`  ${problem}`);

const { counts } = result;
console.log(
  `${counts.places} places set \`fix\` in the old version, with ${counts.texts} texts and ${counts.sentences} sentences. ${counts.converted} texts were converted; ${counts.needEntry} of them need an entry in advice-moved/.`,
);
const failures = problems.length + result.missing.length;
console.log(failures === 0 ? 'No advice is lost.' : `${failures} problems.`);
process.exitCode = failures === 0 ? 0 : 1;
