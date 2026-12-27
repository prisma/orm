#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareAdvice, nameOf, shown, withoutNames } from './advice-check/compare.mjs';
import { whenText } from './advice-check/evaluate.mjs';
import { filesAtCommit } from './advice-check/sources.mjs';

const HELP = `Usage: node projects/delete-error-fix/advice-check.mjs --before <commit> --after <commit> [--slice <name>] [--final]
       node projects/delete-error-fix/advice-check.mjs --slice <name> [--final]

Fails when an error of the old version advises something in \`fix\` that the new version no longer says. It reads both versions from Git and needs no build, so commit what you want to check.

--before <commit>  The old version: the commit where the branch left main.
--after <commit>   The new version, such as HEAD.
--slice <name>     The name of the file advice-moved/<name>.json. Each pull request of this project, called a slice in plan.md, has its own. The file lists each old sentence that the new version says in other words. The check fails if such a sentence has no entry, or if an entry isn't needed. The two commits come from this file, unless you give --before and --after too.
--final            Also fails on any \`fix\` that is left on an error.

advice-moved/<name>.json:
{
  "before": "<commit>",
  "after": "<commit>",
  "moved": [
    { "where": "<file>#<function>", "sentence": "<old sentence>", "now": "<new text>", "reason": "<why>" }
  ]
}
"where" is optional: without it, the entry holds in every place that had the sentence. In "sentence", … stands for anything, so that one entry can hold for all forms of a sentence, such as those with other commands. "now" can be a list, when several actions say it.

What you must read:
The check can't judge meaning. A sentence can stay and get a wrong condition, an opposite, or another order. So it prints every converted place for you to compare, those with conditions first. It leaves out a place only when the new actions say exactly the old sentences, in the old order, and nothing depends on a condition.

What the marks mean:
- and +             the old advice and the new
[when x]            what follows holds only when x is true
⟦when x: ...⟧       this part of the text is there only when x is true
[reached when x]    the code gets to this advice only when x is true

What it can't show:
- the condition under which an error is raised. Exception: if a function raises several errors in the same way, with the same code and message, it shows the condition of each as [reached when x]
- a condition that changes only one word of a text or less, such as the "s" in "files"; it prints the text in each form, and doesn't say when each applies
- which command goes with which label, when both have several forms
- \`.filter()\` and \`.slice()\` on a list of actions: it prints every action of the list, also those that are left out at run time`;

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
  const { places, converted, withEntry, needEntry } = result.counts;
  print(
    `\n${places} places set \`fix\` in the old version. ${converted} of them were converted, and ${withEntry + needEntry} of those say something in other words: ${withEntry} have an entry in advice-moved/, and ${needEntry} still need one. ${result.toRead.length} are listed for you to compare.`,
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

/** Text for the output: the function that sets the advice, then the callers that pass it some of the advice's text. */
const calledBy = ([own, ...callers]) =>
  callers.length === 0
    ? nameOf(own)
    : `${nameOf(own)} (called by ${callers.map(nameOf).join(', which is called by ')})`;

function printPlace(
  { line, where, standsUnder, now, callers, uncertain, before, after, added, recorded },
  print,
) {
  print(
    `  ${line} -> ${now.map((entry) => entry.line).join(', ') || 'nothing'}\n  ${calledBy(where)}`,
  );
  if (uncertain)
    print(
      "  The script can't tell which of these new errors replaces the old one, so it shows them all.",
    );
  if (standsUnder.length > 0) print(`    - [reached when ${whenText(standsUnder)}]`);
  printForms('-', before, print);
  for (const entry of now) {
    if (entry.standsUnder.length > 0)
      print(
        `    + [${now.length > 1 ? `${entry.line} ` : ''}reached when ${whenText(entry.standsUnder)}]`,
      );
  }
  printForms('+', after, print);
  for (const { sentence, always } of added) {
    print(
      `    + new in the error's \`why\` or message${always ? '' : ', but only in some cases'}: ${shown(sentence)}`,
    );
  }
  for (const { where: caller, says } of callers) {
    print(
      says.length === 0
        ? `    The advice of ${calledBy(caller)} changes in the same way as the advice above. It only has other commands or names in it.`
        : `    The code above also sets the advice for errors of ${calledBy(caller)}. Its text is the same in the old and the new version, so only the conditions above are left to compare: ${[...new Set(says)].map(shown).join(' | ')}`,
    );
  }
  for (const { sentence, reason } of recorded) print(`    recorded: ${sentence} (${reason})`);
  print('');
}

/** Prints the forms of an advice text. Of forms that differ only in commands or names, it prints the first and counts the rest. */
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
        `    The closest new text is at ${nearest.line}. It lacks these words: ${nearest.words.map(shown).join(', ')}\n${added(nearest.pieces)}`,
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
