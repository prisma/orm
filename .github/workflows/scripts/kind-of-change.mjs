// Fails a pull request whose description does not tick at least one kind of change in its
// "## Kind of change" section. The release notes list each change under its kind; see
// docs/releases/README.md, "Kinds of change".

import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sectionOf } from './description-sections.mjs';

export const TITLE = 'Kind of change';
export const SECTION = `## ${TITLE}`;

// Pull requests opened before the check existed pass while their description has no section.
export const CUTOFF = '2026-12-18T00:00:00Z';

export const NO_CHANGE = 'No change to behaviour';

export const KINDS = [
  {
    label: NO_CHANGE,
    detail:
      'refactoring, tests, docs, CI or internal code; nothing a user can observe changes. Tick no other box with it.',
  },
  {
    label: 'New feature',
    detail: 'a new API, command, option or capability. Existing behaviour is unchanged.',
  },
  {
    label: 'Bug fix',
    detail:
      'the old behaviour was a mistake, against what the reference documentation describes or what was plainly intended. If the fix also breaks a use that has to keep working (docs/oss/versioning.md), tick Breaking change too, unless it is a security fix.',
  },
  {
    label: 'Change to undocumented detail',
    detail:
      'changes detail the reference documentation does not describe, such as the SQL Prisma sends, the order of rows without `orderBy`, human-readable output, or timing. Or improves what an error or warning says, what it suggests next or how Prisma handles the failure, even where the reference documentation describes it; if the old one was a mistake, tick Bug fix instead. If a use that has to keep working (docs/oss/versioning.md) breaks, tick Breaking change instead.',
  },
  {
    label: 'Security fix',
    detail:
      'fixes a vulnerability. Tick it instead of Breaking change, even when the fix changes behaviour the reference documentation describes.',
  },
  {
    label: 'Dropped support',
    detail:
      'drops a version of Node.js, TypeScript, a database or a driver whose maker has ended support for it. Tick it instead of Breaking change.',
  },
  {
    label: 'Breaking change',
    detail:
      'breaks the structure of errors (their codes, fields, payload, JSON envelope or exit codes), even while improving an error; or changes or removes behaviour the reference documentation describes, or breaks another use that has to keep working (docs/oss/versioning.md), and is not an improved error or warning, a security fix or dropped support. Allowed only in a new major version, to something below GA, or where "What has to keep working" in docs/oss/versioning.md permits it.',
  },
];

export const REJECTS_INPUT = {
  label: 'Rejects input that an earlier release accepted',
  detail:
    'config, schema, CLI arguments or query input that worked before now fails. Tick a kind above as well. For schema, config or command input, that kind is Bug fix (it was accepted by mistake), Security fix or Dropped support, and otherwise Breaking change, never Change to undocumented detail.',
};

const box = ({ label, detail }) => `- [ ] **${label}**: ${detail}`;

export const SECTION_TEMPLATE = [
  SECTION,
  '',
  ...KINDS.map(box),
  '',
  'Also tick this when it applies:',
  '',
  box(REJECTS_INPUT),
].join('\n');

const BOX = /^\s{0,3}[-*+]\s+\[([ xX])\]\s+(.*)$/;

function startsWithLabel(text, label) {
  const plain = text
    .replace(/\*\*|__/g, '')
    .trim()
    .toLowerCase();
  const wanted = label.toLowerCase();
  return plain.startsWith(wanted) && !/[\p{L}\p{N}]/u.test(plain.charAt(wanted.length));
}

export function checkDescription(body) {
  const section = sectionOf(body, TITLE);
  if (section === undefined) return { section: false, kinds: [], rejectsInput: false };
  const ticked = section.flatMap(({ text, prose }) => {
    const match = prose ? BOX.exec(text) : null;
    return match !== null && match[1] !== ' ' ? [match[2]] : [];
  });
  const isTicked = (label) => ticked.some((text) => startsWithLabel(text, label));
  return {
    section: true,
    kinds: KINDS.map(({ label }) => label).filter(isTicked),
    rejectsInput: isTicked(REJECTS_INPUT.label),
  };
}

function problemOf({ section, kinds, rejectsInput }) {
  if (!section) return `The description has no "${SECTION}" section.`;
  if (kinds.length === 0 && rejectsInput) {
    return `The "${SECTION}" section ticks only "${REJECTS_INPUT.label}". That box is ticked in addition to a kind of change, not instead of one.`;
  }
  if (kinds.length === 0)
    return `The "${SECTION}" section of the description ticks no kind of change.`;
  if (kinds.includes(NO_CHANGE) && (kinds.length > 1 || rejectsInput)) {
    const others = kinds.filter((kind) => kind !== NO_CHANGE);
    if (rejectsInput) others.push(REJECTS_INPUT.label);
    return `The "${SECTION}" section ticks "${NO_CHANGE}" together with ${others.map((kind) => `"${kind}"`).join(', ')}. A pull request either changes no behaviour or changes it, so untick one of them.`;
  }
  return undefined;
}

export function failureMessage(result) {
  return [
    problemOf(result),
    'Tick every kind of change this pull request contains, at least one, by changing `[ ]` to `[x]`. The release notes list each change under its kind. docs/releases/README.md, under "Kinds of change", says how to choose.',
    'Editing the description runs this check again. Re-running this run does not help: it reads the description as it was when the run started.',
    `\`\`\`markdown\n${SECTION_TEMPLATE}\n\`\`\``,
  ].join('\n\n');
}

export function run({ event }) {
  const pullRequest = event.pull_request;
  const author = pullRequest.user?.login ?? '';
  if (author.endsWith('[bot]')) {
    return { ok: true, message: `Skipped: ${author} is a bot account.` };
  }
  const result = checkDescription(pullRequest.body);
  if (!result.section && Date.parse(pullRequest.created_at) < Date.parse(CUTOFF)) {
    return {
      ok: true,
      message: `Passed without a "${SECTION}" section, because this pull request was opened before the check started on ${CUTOFF}. Add the section so the release notes list the change under its kind:\n\n\`\`\`markdown\n${SECTION_TEMPLATE}\n\`\`\``,
      notice: true,
    };
  }
  if (problemOf(result) === undefined) {
    return { ok: true, message: `Kind of change: ${result.kinds.join(', ')}.` };
  }
  return { ok: false, message: failureMessage(result) };
}

function main() {
  const { GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY } = process.env;
  const result = run({ event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')) });
  const firstLine = result.message.split('\n')[0];
  if (result.ok) {
    if (result.notice) console.log(`::notice title=Kind of change not stated::${firstLine}`);
    console.log(result.message);
  } else {
    console.log(`::error title=Kind of change not stated::${firstLine}`);
    console.error(result.message);
    process.exitCode = 1;
  }
  if (GITHUB_STEP_SUMMARY && (!result.ok || result.notice)) {
    appendFileSync(GITHUB_STEP_SUMMARY, `${result.message}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
