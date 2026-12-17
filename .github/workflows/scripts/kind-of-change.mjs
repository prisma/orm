// Fails a pull request whose description does not tick at least one kind of change in its
// "## Kind of change" section. The release notes list each change under its kind; see
// docs/releases/README.md, "Kinds of change".

import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { outsideFences } from './api-changes.mjs';

export const SECTION = '## Kind of change';

export const KINDS = [
  {
    label: 'No change to behaviour',
    detail: 'refactoring, tests, docs, CI or internal code.',
  },
  {
    label: 'Addition',
    detail: 'a new API, command, option or feature. Existing behaviour is unchanged.',
  },
  {
    label: 'Bug fix',
    detail: 'behaviour now matches what the documentation describes or what was intended.',
  },
  {
    label: 'Change to undocumented detail',
    detail:
      'detail the reference documentation does not describe, such as the SQL Prisma sends, the order of rows without `orderBy`, the wording of an error message, human-readable output, or timing.',
  },
  {
    label: 'Security fix',
    detail: 'fixes a vulnerability, even when that changes described behaviour.',
  },
  {
    label: 'Dropped support',
    detail:
      'for a version of Node.js, TypeScript, a database or a driver whose maker has ended support for it.',
  },
  {
    label: 'Breaking change',
    detail: 'allowed only before release 8.0, in a new major version, or to something below GA.',
  },
];

export const REJECTS_INPUT = {
  label: 'Rejects input that an earlier release accepted',
  detail: 'config, schema, CLI arguments or query input that worked before now fails.',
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

function sectionOf(body) {
  const lines = (body ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');
  const prose = outsideFences(lines);
  const start = lines.findIndex(
    (line, i) => prose[i] && /^##\s+Kind of change\s*#*\s*$/i.test(line.trim()),
  );
  if (start === -1) return undefined;
  const end = lines.findIndex((line, i) => i > start && prose[i] && /^#{1,2}\s/.test(line.trim()));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((_, i) => prose[start + 1 + i]);
}

function startsWithLabel(text, label) {
  const plain = text
    .replace(/\*\*|__/g, '')
    .trim()
    .toLowerCase();
  const wanted = label.toLowerCase();
  return plain.startsWith(wanted) && !/[\p{L}\p{N}]/u.test(plain.charAt(wanted.length));
}

export function checkDescription(body) {
  const section = sectionOf(body);
  if (section === undefined) return { section: false, kinds: [], rejectsInput: false };
  const ticked = section.flatMap((line) => {
    const match = BOX.exec(line);
    return match !== null && match[1] !== ' ' ? [match[2]] : [];
  });
  const isTicked = (label) => ticked.some((text) => startsWithLabel(text, label));
  return {
    section: true,
    kinds: KINDS.map(({ label }) => label).filter(isTicked),
    rejectsInput: isTicked(REJECTS_INPUT.label),
  };
}

export function failureMessage({ section }) {
  const problem = section
    ? `The "${SECTION}" section of the description ticks no kind of change.`
    : `The description has no "${SECTION}" section.`;
  return [
    problem,
    'Tick every kind of change this pull request contains, at least one, by changing `[ ]` to `[x]`. The release notes list each change under its kind. docs/releases/README.md, under "Kinds of change", says how to choose.',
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
  if (result.kinds.length > 0) {
    return { ok: true, message: `Kind of change: ${result.kinds.join(', ')}.` };
  }
  return { ok: false, message: failureMessage(result) };
}

function main() {
  const { GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY } = process.env;
  const result = run({ event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')) });
  if (result.ok) {
    console.log(result.message);
    return;
  }
  console.log(`::error title=Kind of change not stated::${result.message.split('\n')[0]}`);
  console.error(result.message);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${result.message}\n`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
