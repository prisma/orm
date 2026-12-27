#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareAdvice, shown, withoutNames } from './advice-check/compare.mjs';
import { filesAtCommit } from './advice-check/sources.mjs';

const HELP = `Usage: node projects/delete-error-fix/advice-check.mjs --before <commit> --after <commit> [--slice <name>] [--final]

Fails when an error of the old version advises something in \`fix\` that the new version no longer says. It reads both versions from Git and needs no build, so commit what you want to check.

--before <commit>  The old version: the commit where the branch left main.
--after <commit>   The new version, such as HEAD.
--slice <name>     The pull request that is checked. A sentence that it says in other words needs an entry in advice-moved/<name>.json, and each entry there must be needed. The files of other slices don't count. Without --before and --after, the two commits come from this file.
--final            Also fails on any \`fix\` that is left on an error.

advice-moved/<name>.json:
{
  "before": "<commit>",
  "after": "<commit>",
  "moved": [
    { "where": "<file>#<function>", "sentence": "<old sentence>", "now": "<new text>", "reason": "<why>" }
  ]
}
"where" is optional: without it, the entry holds in every place that had the sentence. "now" can be a list, when several actions say it.

What it can't see: whether a condition moved to the wrong action, and whether \`reason\` or \`commands\` hold advice that the command line doesn't print. So read the list of advice that is not word for word the same.`;

/** Runs the check and gives the exit code. `repository` is where the commits are, `records` the folder with the files of moved advice. */
export function main(args, { repository, records, print }) {
  const { values: options } = parseArgs({
    args,
    options: {
      before: { type: 'string' },
      after: { type: 'string' },
      slice: { type: 'string' },
      final: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (options.help) {
    print(HELP);
    return 0;
  }
  const record = options.slice === undefined ? { moved: [] } : readRecord(records, options.slice);
  const before = options.before ?? record.before;
  const after = options.after ?? record.after;
  if (before === undefined || after === undefined) {
    print(HELP);
    return 2;
  }
  const result = compareAdvice(
    filesAtCommit(before, repository),
    filesAtCommit(after, repository),
    record.moved,
    { final: options.final },
  );
  const problems = [
    ...result.problems,
    ...record.moved
      .filter((entry) => !result.used.has(entry))
      .map(
        ({ sentence }) =>
          `advice-moved/${options.slice}.json: this entry isn't needed: ${sentence}`,
      ),
  ];
  printReworded(result.reworded, print);
  printMissing(result.missing, print);
  for (const problem of problems) print(problem);
  const { places, converted, needEntry } = result.counts;
  print(
    `\n${places} places set \`fix\` in the old version. ${converted} of them were converted, and ${needEntry} of those need an entry in advice-moved/.`,
  );
  const failures = problems.length + result.missing.length;
  print(
    failures === 0
      ? 'No advice is lost.'
      : `${failures} ${failures === 1 ? 'problem' : 'problems'}.`,
  );
  return failures === 0 ? 0 : 1;
}

function readRecord(folder, slice) {
  const file = join(folder, `${slice}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { moved: [] };
}

const added = (texts) => texts.map((text) => `    + ${shown(text)}`).join('\n');

function printReworded(reworded, print) {
  if (reworded.length === 0) return;
  print(
    'Advice that is not word for word the same. Read each, because matching words do not prove matching sense.\n',
  );
  const variants = Map.groupBy(reworded, ({ was, sentence }) => `${was} ${withoutNames(sentence)}`);
  for (const [{ line, was, sentence, now, reason }, ...others] of variants.values()) {
    print(`  ${was} -> ${line}\n    - ${shown(sentence)}\n${added(now)}`);
    if (reason !== undefined) print(`    recorded: ${reason}`);
    if (others.length > 0) print(`    and ${others.length} more with other commands or names`);
    print('');
  }
}

function printMissing(missing, print) {
  if (missing.length === 0) return;
  print('Advice that the new version does not say:\n');
  for (const { line, where, sentence, errors, found, nearest } of missing) {
    print(`  ${line}\n    - ${shown(sentence)}\n    where: ${where}`);
    if (errors > 1) print(`    ${found} of the ${errors} errors there still say it`);
    if (nearest !== undefined) {
      print(
        `    nearest: ${nearest.line}, without: ${nearest.words.map(shown).join(' ')}\n${added(nearest.pieces)}`,
      );
    }
    print('');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), {
    repository: import.meta.dirname,
    records: join(import.meta.dirname, 'advice-moved'),
    print: console.log,
  });
}
