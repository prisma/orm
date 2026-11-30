// Usage: node wip/fx/rebuild-records.mjs <package> <compat log of a run with no records>
// Writes the package's api-breaks.json: one record per break the log prints, with the build's
// fingerprint, and a reason made from the reasons the existing records give that break, the
// generic open-sets reason replaced by the sets the export reaches that this branch opened.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { exportOfLine } from '../../scripts/public-api/api-lines.mjs';
import { fingerprintLines } from '../../scripts/public-api/fingerprint.mjs';

const [pkg, log] = process.argv.slice(2);
const root = new URL('../../', import.meta.url).pathname;
const dir = `packages/9-public/@prisma/${pkg}`;
const GENERIC =
  'A set of values in the framework that this export uses now carries a catch-all member, so a later 8.x release may add a value and code that switches over it needs a default branch; see "Sets of values" in docs/Public API Compatibility.md.';
const TAIL =
  'so a later 8.x release may add a value and code that switches over it needs a default branch; see "Sets of values" in docs/Public API Compatibility.md.';

const show = (rev, file) => {
  try {
    return execFileSync('git', ['show', `${rev}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  } catch {
    return undefined;
  }
};

const apiNow = {};
const apiMain = {};
const apiOf = (p) => (apiNow[p] ??= readFileSync(`${root}packages/9-public/@prisma/${p}/api.txt`, 'utf8'));
const mainApiOf = (p) => (apiMain[p] ??= show('origin/main', `packages/9-public/@prisma/${p}/api.txt`) ?? '');

const CATCH_ALL = /& \{\}\)|'%future added value'/;
const baseName = (name) => name.replace(/_\d+$/, '');
const MEMBER = /^(?:class|interface|enum|namespace) [\w$]+, (?:(?:abstract|static|protected|private|public|readonly) )*(?:required|optional) (?:property|method) ([\w$]+)/;

function catchAllLabels(text) {
  const labels = new Map();
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#') || !CATCH_ALL.test(line)) continue;
    let owner;
    try {
      owner = baseName(exportOfLine(line).name);
    } catch {
      continue;
    }
    const rest = line.replace(/^(\.[^:]*: |\(not exported\) )/, '').replace(/^deprecated: /, '');
    const member = MEMBER.exec(rest)?.[1];
    const label = member === undefined ? owner : `${owner}.${member}`;
    labels.set(label, owner);
  }
  return labels;
}

const opened = {};
function openedIn(p) {
  if (opened[p]) return opened[p];
  const now = catchAllLabels(apiOf(p));
  const before = catchAllLabels(mainApiOf(p));
  const result = new Map();
  for (const [label, owner] of now) if (!before.has(label)) result.set(label, owner);
  return (opened[p] = result);
}

const OTHER = /@prisma\/(orm-[\w-]+)((?:\/[\w.-]+)*)\.([A-Za-z_$][\w$]*)/g;
import { readdirSync } from 'node:fs';
const FIRST = ['orm-framework', 'orm-toolchain', 'orm-family-sql', 'orm-family-mongo'];
const HOME = [...FIRST, ...readdirSync(`${root}packages/9-public/@prisma`).filter((p) => !FIRST.includes(p))];
const declaredIn = {};
function ownersByName(p) {
  if (declaredIn[p]) return declaredIn[p];
  const owners = new Map();
  for (const line of apiOf(p).split('\n')) {
    if (line === '' || line.startsWith('#')) continue;
    try {
      const { subpath, name } = exportOfLine(line);
      if (!owners.has(name)) owners.set(name, subpath ?? '(not exported)');
    } catch {}
  }
  return (declaredIn[p] = owners);
}

function linesOf(p, sub, n) {
  return fingerprintLines(apiOf(p), sub === '(not exported)' ? undefined : sub, n);
}

function causes(path, name) {
  const found = new Map();
  const seen = new Set();
  const queue = [[pkg, path, name]];
  while (queue.length > 0) {
    const [p, sub, n] = queue.pop();
    const key = `${p}\0${sub}\0${n}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let lines;
    try {
      lines = linesOf(p, sub, n);
    } catch {
      continue;
    }
    const owners = new Set();
    const local = ownersByName(p);
    for (const line of lines) {
      try {
        owners.add(baseName(exportOfLine(line).name));
      } catch {}
      for (const m of line.matchAll(OTHER)) queue.push([m[1], m[2] === '' ? '.' : `.${m[2]}`, m[3]]);
      const text = line.replace(/^(\.[^:]*: |\(not exported\) )/, '');
      for (const [word] of text.matchAll(/\b[A-Z][\w$]*\b/g)) {
        if (local.has(word)) continue;
        const home = HOME.find((h) => h !== p && ownersByName(h).has(word));
        if (home) queue.push([home, ownersByName(home).get(word), word]);
      }
    }
    for (const [label, owner] of openedIn(p)) if (owners.has(owner)) found.set(label, owner);
  }
  return found;
}

const BY_MESSAGE = [
  [/%future added value.*(kind: "function"; readonly expression|kind: "literal"; readonly value)/, 'ColumnDefault'],
  [/UnionFieldType/, 'ContractFieldType'],
  [/ContractSourceFormat/, 'ContractSourceFormat'],
  [/WrittenValue/, 'WrittenValue'],
  [/'MigrationOperationClass'/, 'MigrationOperationClass'],
  [/kind: "storage"; readonly name: string/, 'MigrationSubject'],
];
const fromMessage = (message) => BY_MESSAGE.find(([pattern]) => pattern.test(message ?? ''))?.[1];

const list = (names) =>
  names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

function setReason(name, found, first) {
  const labels = [...found.keys()].sort((x, y) => (x === first ? -1 : y === first ? 1 : x < y ? -1 : 1));
  const own = labels.filter((label) => found.get(label) === baseName(name));
  const used = labels.filter((label) => found.get(label) !== baseName(name));
  if (own.length > 0 && used.length === 0)
    return `${list(own)} now ${own.length === 1 ? 'carries' : 'carry'} a catch-all member, ${TAIL}`;
  if (own.length > 0)
    return `${list(own)}, and the sets it uses ${list(used)}, now carry a catch-all member, ${TAIL}`;
  return `It uses ${list(used)}, which now ${used.length === 1 ? 'carries' : 'carry'} a catch-all member, ${TAIL}`;
}

const sentencesOf = (text) =>
  text
    .split(/(?<=[.)])\s+(?=[A-Z`])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');

const id = (r) => `${r.path}\0${r.export}\0${r.test}`;
const existing = JSON.parse(readFileSync(`${root}${dir}/api-breaks.json`, 'utf8'));
const mainReasons = new Set(JSON.parse(show('origin/main', `${dir}/api-breaks.json`) ?? '[]').map((r) => r.reason));
const reasonsById = new Map();
for (const r of existing) reasonsById.set(id(r), [...(reasonsById.get(id(r)) ?? []), r.reason]);

const breaks = [];
let message;
for (const line of readFileSync(log, 'utf8').split('\n')) {
  const head = /^  break  \S+: \S+ \(\w+\): (.*)$/.exec(line);
  if (head) message = head[1];
  const m = /^\s+to record it: (\{.*\})$/.exec(line);
  if (m) {
    const printed = JSON.parse(m[1]);
    if (!breaks.some((b) => id(b) === id(printed))) breaks.push({ ...printed, message });
  }
}

const order = new Map(existing.map((r, i) => [id(r), i]).reverse());
const flagged = [];
const mainSentences = new Set([...mainReasons].flatMap(sentencesOf));
const records = breaks.map((b) => {
  const prior = [...new Set((reasonsById.get(id(b)) ?? []).flatMap(sentencesOf))];
  const hadGeneric = (reasonsById.get(id(b)) ?? []).some((r) => r.includes(GENERIC));
  const kept = prior.filter((x) => mainSentences.has(x) || !x.includes('catch-all member'));
  const branchSets = prior.filter((x) => !mainSentences.has(x) && x.includes('catch-all member'));
  const reasons = [...kept];
  const found = causes(b.path, b.export);
  const named = fromMessage(b.message);
  const sentinelInMessage = /%future added value|string & \{\}/.test(b.message ?? '');
  const branchChanged = prior.length === 0 || branchSets.length > 0 || hadGeneric || sentinelInMessage;
  if (named !== undefined && !found.has(named)) found.set(named, named);
  if (branchChanged && found.size > 0) reasons.push(setReason(b.export, found, named));
  else if (branchSets.length > 0) {
    reasons.push(...branchSets);
    flagged.push(`branch set reason kept, nothing traced: ${b.path} ${b.export} (${b.test})`);
  }
  if (prior.length === 0) flagged.push(`new break: ${b.path} ${b.export} (${b.test}) -> ${reasons.join(' ') || '(none)'}`);
  if (reasons.length === 0) reasons.push('…');
  const { message: _message, ...record } = b;
  const sentences = reasons
    .join(' ')
    .split(/(?<=[.)])\s+(?=[A-Z`])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
  return { ...record, reason: [...new Set(sentences)].join(' ') };
});
records.sort((a, b) => (order.get(id(a)) ?? 1e9) - (order.get(id(b)) ?? 1e9));
writeFileSync(`${root}${dir}/api-breaks.json`, `${JSON.stringify(records, null, 2)}\n`);
console.log(`${pkg}: ${existing.length} records before, ${records.length} after`);
for (const f of flagged) console.log(`  ${f}`);
