import { CLOSE, OPAQUE, OPEN } from './evaluate.mjs';
import { isCopy, Places } from './places.mjs';
import { Sources } from './sources.mjs';

/** Words that a sentence can lose or gain when it is split into labels and commands, and that carry no sense of their own there. "Not", "only", "if" and the like are not among them. */
const JOINING_WORDS = new Set(
  'a an the and or then to with by which that this it its them instead also run running use you can'.split(
    ' ',
  ),
);

/** The most places that a sentence can be split over. Words that are scattered over more are not that sentence. */
const MAX_PIECES = 4;

/** `fix` properties that belong to no error and stay, as "Types and options" in the spec says. */
const NOT_ON_AN_ERROR = [
  'packages/3-targets/postgres/1-target/src/core/migrations/planner.ts#postgresNamespaceRenameRefusal',
];

/**
 * Compares what the errors of two versions advise. `before` and `after` map file paths to texts, `moved` has the entries of a record.
 *
 * `missing` are the sentences of a `fix` in the old version that no error in the same place says in the new one, `reworded` those it says in other words or in another order, `used` the entries that stand for a missing sentence.
 */
export function compareAdvice(before, after, moved = [], { final = false } = {}) {
  const old = new Places(new Sources(before));
  const current = new Places(new Sources(after));
  const result = {
    problems: [],
    missing: [],
    reworded: [],
    used: new Set(),
    counts: { places: 0, converted: 0, needEntry: 0 },
  };
  for (const { line, text } of [...old.unfollowed, ...current.unfollowed]) {
    result.problems.push(`${line}: can't follow this advice to what it says: ${shown(text)}`);
  }
  if (final) {
    for (const { line, where } of current.fixes) {
      if (!NOT_ON_AN_ERROR.some((key) => where[0] === key)) {
        result.problems.push(`${line}: an error still has \`fix\``);
      }
    }
  }
  checkCopies(old, current, result);
  checkSentences(old, current, moved, result);
  return result;
}

const outermost = ({ where }) => where.at(-1);
const withoutPath = (key) => key.replace(/(#[^.]+)\..*$/, '$1');

/**
 * The entries of the new version that stand where an entry of the old one stood: in the same function, or in the same property of a constant, or in the same constant. When that declaration is gone, it can have a new name, so the declaration counts that is new in its file and has the most words of the old name.
 */
function inSamePlace(entry, entries, { old, current }) {
  const key = outermost(entry);
  const steps = [
    ({ where }) => where.includes(key),
    ({ where }) => where.some((at) => withoutPath(at) === withoutPath(key)),
    ({ where }) => where.includes(entry.where[0]),
  ];
  for (const isThere of steps) {
    const there = entries.filter(isThere);
    if (there.length > 0) return there;
  }
  if (current.declares(key)) return [];
  const file = key.split('#')[0];
  let best = { score: 0, there: [] };
  for (const candidate of entries) {
    for (const at of candidate.where) {
      if (!at.startsWith(`${file}#`) || old.declares(at)) continue;
      const score = sharedNameWords(key, at);
      if (score > best.score) best = { score, there: [] };
      if (score === best.score && score > 0) best.there.push(candidate);
    }
  }
  return best.there;
}

/** How many words two names have in common; the property of a constant counts most, so that `ADVICE.ref` is compared with `ACTIONS.ref`. */
function sharedNameWords(a, b) {
  const [nameA, ...pathA] = a.split('#')[1].split('.');
  const [nameB, ...pathB] = b.split('#')[1].split('.');
  const words = (name) => name.split(/_|(?<=[a-z])(?=[A-Z])/).map((word) => word.toLowerCase());
  const inB = new Set(words(nameB));
  const shared = words(nameA).filter((word) => inB.has(word)).length;
  return shared === 0
    ? 0
    : shared + (pathA.length > 0 && pathA.join('.') === pathB.join('.') ? 100 : 0);
}

function checkCopies(old, current, result) {
  const passesOn = (entry) => /\.nextActions\b/.test(entry.source) || entry.texts.some(isCopy);
  for (const entry of old.fixes) {
    if (!entry.texts.some(isCopy)) continue;
    const near = (entries) =>
      entries.filter(({ where }) => where.some((key) => entry.where.includes(key)));
    if (near(current.nextActions).some(passesOn)) continue;
    if (entry.where.some((key) => current.spreads.has(key))) continue;
    const passedOn = near(old.nextActions).some(passesOn);
    const stillFix = near(current.fixes).some(({ texts }) => texts.some(isCopy));
    if (stillFix && !passedOn) continue;
    result.problems.push(
      `${entry.line}: ${outermost(entry)} copies the advice of another error, and no longer passes its nextActions on`,
    );
  }
}

function checkSentences(old, current, moved, result) {
  const groups = new Map();
  const places = new Map();
  for (const entry of old.fixes) {
    const texts = entry.texts.filter((text) => !isCopy(text) && /[A-Za-z]/.test(text));
    if (!places.has(entry.line)) places.set(entry.line, new Set());
    for (const sentence of texts.flatMap(sentencesOf)) {
      const key = `${outermost(entry)}\n${sentence}`;
      let group = groups.get(key);
      if (group === undefined) {
        // Whether every text that the place can give has the sentence.
        const always = texts.every((text) => sentencesOf(text).includes(sentence));
        group = { entry, sentence, always, errors: new Set() };
        groups.set(key, group);
      }
      group.errors.add(entry.error);
      places.get(entry.line).add(group);
    }
  }
  for (const group of groups.values()) checkSentence(group, old, current, moved, result);
  const placesWith = (...states) =>
    [...places.values()].filter((of) => [...of].some(({ state }) => states.includes(state))).length;
  result.counts = {
    places: places.size,
    converted: placesWith('verbatim', 'reworded', 'moved', 'missing'),
    needEntry: placesWith('moved', 'missing'),
  };
}

function checkSentence(group, old, current, moved, result) {
  const { entry, sentence, errors } = group;
  const versions = { old, current };
  const kept = new Set();
  const found = new Map();
  let nearest;
  const consider = (candidate, forms) => {
    if (found.has(candidate.error)) return;
    const match = matchInForms(sentence, forms, group.always);
    if (match === undefined) return;
    if (match.missing.length === 0) found.set(candidate.error, { candidate, ...match });
    else if (nearest === undefined || match.missing.length < nearest.missing.length) {
      nearest = { candidate, ...match };
    }
  };
  for (const candidate of inSamePlace(entry, current.fixes, versions)) {
    if (candidate.texts.some((text) => sentencesOf(text).includes(sentence)))
      kept.add(candidate.error);
  }
  if (kept.size >= errors.size) {
    group.state = 'kept';
    return;
  }
  const candidates = inSamePlace(
    entry,
    [...current.nextActions, ...current.constants],
    versions,
  ).filter(({ error }) => !kept.has(error));
  for (const candidate of candidates) consider(candidate, formsOf(candidate, candidate.said));
  if (kept.size + found.size < errors.size) {
    for (const candidate of candidates) {
      for (const key of candidate.where) {
        for (const said of current.saidWhereUsed(key)) {
          consider(candidate, formsOf(candidate, [...candidate.said, ...said]));
        }
      }
    }
  }
  if (kept.size + found.size >= errors.size) {
    const others = [...found.values()].filter(({ verbatim }) => !verbatim);
    group.state = others.length === 0 ? 'verbatim' : 'reworded';
    if (others.length > 0) {
      const now = [...new Set(others.flatMap(({ pieces }) => pieces))];
      result.reworded.push({ line: others[0].candidate.line, was: entry.line, sentence, now });
    }
    return;
  }
  const record = moved.find(
    (item) =>
      plain(item.sentence) === plain(sentence) &&
      (item.where === undefined || item.where === outermost(entry)),
  );
  const line = `${entry.line} (${entry.where.join(' <- ')})`;
  if (record === undefined) {
    group.state = 'missing';
    result.missing.push({
      line,
      where: outermost(entry),
      sentence,
      errors: errors.size,
      found: kept.size + found.size,
      nearest: nearest && {
        line: nearest.candidate.line,
        words: nearest.missing,
        pieces: nearest.pieces,
      },
    });
    return;
  }
  group.state = 'moved';
  result.used.add(record);
  const said = candidates.flatMap((candidate) => [
    ...candidate.lists.flat(),
    ...candidate.said.flat(),
    ...candidate.where.flatMap((key) => current.saidWhereUsed(key).flat(2)),
  ]);
  for (const now of [record.now].flat()) {
    if (!said.some((text) => plain(text).includes(plain(now)))) {
      result.problems.push(
        `${line}: the record says that this advice moved to text that isn't there: ${now}`,
      );
    }
  }
  result.reworded.push({
    line: candidates[0]?.line ?? line,
    was: entry.line,
    sentence,
    now: [record.now].flat(),
    reason: record.reason,
  });
}

/**
 * The forms an error can take, each as what a reader sees of it in parts that belong together: every action, and every sentence of `why` and of the message. Which conditions go together isn't known, so each text occurs in at least one form.
 */
function formsOf({ lists }, said) {
  const own = lists.filter((list) => !list.every(isCopy));
  const parts = [own.length === 0 ? [[]] : own, ...said.map((texts) => texts.map(sentencesOf))];
  const count = Math.max(...parts.map((part) => part.length));
  return Array.from({ length: count }, (_, i) => parts.flatMap((part) => part[i % part.length]));
}

/** How a sentence is said in the forms of an error: in each of them when the old error always said it, or else in at least one. */
function matchInForms(sentence, forms, always) {
  const matches = forms.map((pieces) => matchIn(sentence, pieces));
  const failed = matches.filter(({ missing }) => missing.length > 0);
  if (failed.length > 0 && (always || failed.length === matches.length)) {
    return failed.reduce((a, b) => (b.missing.length < a.missing.length ? b : a));
  }
  return (
    matches.find(({ missing, verbatim }) => missing.length === 0 && !verbatim) ??
    matches.find(({ missing }) => missing.length === 0)
  );
}

/** Which pieces say a sentence, and which of its words none of them has. */
function matchIn(sentence, pieces) {
  const whole = plain(sentence);
  const same = pieces.find((piece) => plain(piece).includes(whole));
  if (same !== undefined) return { missing: [], pieces: [same], verbatim: true };
  let missing = [...new Set(wordsOf(sentence))];
  const chosen = [];
  const wordSets = pieces.map((piece) => ({ piece, words: new Set(wordsOf(piece)) }));
  while (missing.length > 0 && chosen.length < partsOf(sentence)) {
    const scored = wordSets.map(({ piece, words }) => ({
      piece,
      words,
      count: missing.filter((word) => words.has(word)).length,
    }));
    const best = scored.reduce((a, b) => (b.count > a.count ? b : a), { count: 0 });
    if (best.count === 0) break;
    missing = missing.filter((word) => !best.words.has(word));
    chosen.push(best.piece);
  }
  return { missing, pieces: chosen, verbatim: false };
}

/** How many actions a sentence can become: one for each command, address or alternative it has. */
function partsOf(sentence) {
  const code = (sentence.match(/`[^`]+`|https?:/g) ?? []).length;
  const alternatives = (sentence.match(/;|,? (?:or|then) |, and /g) ?? []).length;
  return Math.min(MAX_PIECES, 1 + Math.max(code - 1, 0) + alternatives);
}

const PLACEHOLDER = new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`, 'g');

/** The sentences of a text. A placeholder is one word, whatever its name has in it. */
export function sentencesOf(text) {
  const names = [];
  const held = text.replace(PLACEHOLDER, (placeholder) => {
    names.push(placeholder);
    return `${OPEN}${names.length - 1}${CLOSE}`;
  });
  return held
    .split('\n')
    .flatMap((line) =>
      line.split(/(?<=[.!?][`"')]?)(?<!\b(?:e\.g|i\.e|etc)\.)\s+(?=[A-Z`"'(\uE000{<-])/),
    )
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[A-Za-z\uE000]/.test(sentence))
    .map((sentence) => sentence.replace(PLACEHOLDER, (_, index) => names[Number(index)]));
}

function wordsOf(text) {
  return text
    .replace(PLACEHOLDER, (placeholder) => placeholder.replace(/\s+/g, '·'))
    .replaceAll('{bin}', 'prisma')
    .split(/\s+/)
    .map((word) => word.replace(/^[`"'(),.;:!?→[\]]+|[`"'(),.;:!?[\]]+$/g, '').toLowerCase())
    .filter((word) => word !== '' && !JOINING_WORDS.has(word))
    .map(withoutEnding);
}

/** A verb has another ending in a label ("this applies ...") than in the middle of a sentence ("after applying ..."). */
function withoutEnding(word) {
  if (!/^[a-z]{5,}$/.test(word)) return word;
  return word
    .replace(/(ies|ying)$/, 'y')
    .replace(/(?<!s)s$/, '')
    .replace(/ing$/, '')
    .replace(/e$/, '');
}

/** A text without what may differ between two that say the same word for word. */
function plain(text) {
  return shown(text)
    .replaceAll('{bin}', 'prisma')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:]$/, '')
    .toLowerCase();
}

/** A sentence without its commands and names, by which its variants with other commands are known. */
export const withoutNames = (sentence) =>
  sentence.replace(/`[^`]*`/g, '`…`').replace(PLACEHOLDER, '…');

/** A text as it stands in the source, with `${name}` for what is known only at run time. */
export const shown = (text) =>
  text.replaceAll(OPEN, '${').replaceAll(CLOSE, '}').replaceAll(OPAQUE, '');
