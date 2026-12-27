#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareAdvice, shown, withoutNames } from './advice-check/compare.mjs';
import { whenText } from './advice-check/evaluate.mjs';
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

It can't judge meaning: a sentence can stay and get a wrong condition, an opposite, or another order. So it lists every converted place for you to read, the ones with conditions first, except where the new actions say exactly the old sentences in the old order and nothing depends on a condition. \`[when x]\` stands before what holds only under a condition, and \`⟦when x: ...⟧\` around a part of a text. It can't show the condition under which an error is raised, unless several errors in the function are raised alike; the condition on a part of one word, whose forms are all printed; and which command goes with which label when both have several forms.

It doesn't see \`.filter()\` or \`.slice()\` on a list of actions as a condition: it prints every action of the list, also those that are left out at run time.`;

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
  printToRead(result.toRead, print);
  printMissing(result.missing, print);
  for (const problem of problems) print(problem);
  const { places, converted, needEntry } = result.counts;
  print(
    `\n${places} places set \`fix\` in the old version. ${converted} of them were converted, and ${needEntry} of those need an entry in advice-moved/. ${result.toRead.length} are listed to read.`,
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

/** Prints the places whose meaning a person has to compare. */
export function printToRead(toRead, print) {
  const groups = [
    ['Advice with conditions', toRead.filter(({ conditional }) => conditional)],
    ['Other advice', toRead.filter(({ conditional }) => !conditional)],
  ];
  for (const [title, places] of groups) {
    if (places.length === 0) continue;
    print(
      `${title}, ${places.length} to read: does the new advice mean the same, under the same conditions?\n`,
    );
    for (const place of places) printPlace(place, print);
  }
}

function printPlace(
  { line, where, standsUnder, now, callers, uncertain, before, after, added, recorded },
  print,
) {
  print(
    `  ${line} -> ${now.map((entry) => entry.line).join(', ') || 'nothing'}\n  ${where.map((key) => key.split('#')[1]).join(' <- ')}`,
  );
  if (uncertain) print('  more than one error there can be the new one, so all of them are shown');
  if (standsUnder.length > 0) print(`    - [where ${whenText(standsUnder)}]`);
  printForms('-', before, print);
  for (const entry of now) {
    if (entry.standsUnder.length > 0)
      print(
        `    + [${now.length > 1 ? `${entry.line} ` : ''}where ${whenText(entry.standsUnder)}]`,
      );
  }
  printForms('+', after, print);
  for (const { sentence, always } of added) {
    print(`    + why or message${always ? '' : ', in some of its forms'}: ${shown(sentence)}`);
  }
  for (const { where: caller, says } of callers) {
    const name = caller.map((key) => key.split('#')[1]).join(' <- ');
    print(
      says.length === 0
        ? `    likewise, with other commands or names: ${name}`
        : `    likewise, the same in both versions: ${name}: ${[...new Set(says)].map(shown).join(' | ')}`,
    );
  }
  for (const { sentence, reason } of recorded) print(`    recorded: ${sentence} (${reason})`);
  print('');
}

/** Prints each form once, although it can occur with many commands. */
function printForms(sign, forms, print) {
  const variants = Map.groupBy(forms, ({ when, parts }) =>
    withoutNames(JSON.stringify([when, parts.map((part) => [part.when, part.said])])),
  );
  for (const [{ when, parts }, ...others] of variants.values()) {
    if (when !== undefined) print(`    ${sign} [when ${whenText(when)}]`);
    if (parts.length === 0) print(`    ${sign} no advice`);
    for (const part of parts) {
      const condition = part.when === undefined ? '' : `[when ${whenText(part.when)}] `;
      print(`    ${sign} ${condition}${shown(part.said).replaceAll('\n', `\n    ${sign} `)}`);
    }
    if (others.length > 0)
      print(`      (and ${others.length} more like it, with other commands or names)`);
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
