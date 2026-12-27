import { CLOSE, OPAQUE, OPEN } from './evaluate.mjs';
import { isCopy, Places } from './places.mjs';
import { Sources } from './sources.mjs';

/** Words that a sentence can lose or gain when it is split into labels and commands, and that carry no sense of their own there. "Not", "only", "if" and the like are not among them. */
const JOINING_WORDS = new Set(
  'a an the and or then to with by which that this it its them instead also run running you can'.split(
    ' ',
  ),
);

/** A sentence can be split into a few actions. Words that are scattered over more places than this are not that sentence. */
const MAX_PIECES = 4;

/** `fix` properties that belong to no error and stay, as "Types and options" in the spec says. */
const NOT_ON_AN_ERROR = [];

/**
 * Compares what the errors of two versions advise. `before` and `after` map file paths to texts, `moved` is a list of the entries of the records.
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
    counts: {
      places: new Set(old.fixes.map(({ line }) => line)).size,
      texts: 0,
      converted: 0,
      needEntry: 0,
      sentences: 0,
      verbatim: 0,
    },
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

/** The entries of the new version in the same declaration as an entry of the old one: the same function, the same property of a constant, or failing that the same constant. */
function inSamePlace(entry, entries) {
  const key = outermost(entry);
  const same = entries.filter(({ where }) => where.includes(key));
  if (same.length > 0) return same;
  const near = entries.filter(({ where }) =>
    where.some((at) => withoutPath(at) === withoutPath(key)),
  );
  return near.length > 0 ? near : entries.filter(({ where }) => where.includes(entry.where[0]));
}

function checkCopies(old, current, result) {
  const passesOn = (entry) => /\.nextActions\b/.test(entry.source) || entry.texts.some(isCopy);
  for (const entry of old.fixes) {
    if (!entry.texts.some(isCopy)) continue;
    if (inSamePlace(entry, current.nextActions).some(passesOn)) continue;
    if (entry.where.some((key) => current.spreads.has(key))) continue;
    const passedOn = inSamePlace(entry, old.nextActions).some(passesOn);
    const stillFix = inSamePlace(entry, current.fixes).some(({ texts }) => texts.some(isCopy));
    if (stillFix && !passedOn) continue;
    result.problems.push(
      `${entry.line}: ${outermost(entry)} copies the advice of another error, and no longer passes its nextActions on`,
    );
  }
}

function checkSentences(old, current, moved, result) {
  const { counts } = result;
  const groups = new Map();
  const texts = new Map();
  for (const entry of old.fixes) {
    for (const text of entry.texts) {
      if (isCopy(text) || !/[A-Za-z]/.test(text)) continue;
      const textKey = `${outermost(entry)}\n${text}`;
      if (!texts.has(textKey)) texts.set(textKey, []);
      for (const sentence of sentencesOf(text)) {
        const key = `${outermost(entry)}\n${sentence}`;
        let group = groups.get(key);
        if (group === undefined) {
          group = { entry, sentence, errors: new Set() };
          groups.set(key, group);
        }
        group.errors.add(entry.error);
        texts.get(textKey).push(group);
      }
    }
  }
  for (const group of groups.values()) checkSentence(group, old, current, moved, result);
  counts.texts = texts.size;
  counts.sentences = groups.size;
  for (const sentences of texts.values()) {
    if (sentences.some(({ state }) => state !== 'kept')) counts.converted += 1;
    if (sentences.some(({ state }) => state === 'moved' || state === 'missing'))
      counts.needEntry += 1;
  }
  counts.verbatim = [...groups.values()].filter(({ state }) => state === 'verbatim').length;
}

function checkSentence(group, old, current, moved, result) {
  const { entry, sentence, errors } = group;
  const kept = new Set();
  const found = new Map();
  let nearest;
  const consider = (candidate, pieces) => {
    if (found.has(candidate.error)) return;
    const match = matchIn(sentence, pieces);
    if (match.missing.length === 0) found.set(candidate.error, { candidate, ...match });
    else if (nearest === undefined || match.missing.length < nearest.missing.length) {
      nearest = { candidate, ...match };
    }
  };
  for (const candidate of inSamePlace(entry, current.fixes)) {
    if (candidate.texts.some((text) => sentencesOf(text).includes(sentence)))
      kept.add(candidate.error);
  }
  if (kept.size >= errors.size) {
    group.state = 'kept';
    return;
  }
  const candidates = inSamePlace(entry, current.nextActions).filter(
    ({ error }) => !kept.has(error),
  );
  for (const candidate of candidates) consider(candidate, piecesOf(candidate));
  if (kept.size + found.size < errors.size) {
    for (const candidate of candidates) {
      if (found.has(candidate.error)) continue;
      const said = candidate.where.flatMap((key) => current.saidWhereUsed(key));
      consider(candidate, [...piecesOf(candidate), ...said.flatMap(sentencesOf)]);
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
      plain(item.sentence) === plain(shown(sentence)) &&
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
    ...piecesOf(candidate),
    ...candidate.where.flatMap((key) => current.saidWhereUsed(key)),
  ]);
  for (const now of [record.now].flat()) {
    if (!said.some((text) => plain(shown(text)).includes(plain(now)))) {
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

/** What a reader sees of an error, in parts that belong together: each action, each sentence of `why` and of the message. */
const piecesOf = ({ texts, whys, messages }) => [
  ...texts,
  ...[...whys, ...messages].flatMap(sentencesOf),
];

/** Which pieces say a sentence, and which of its words none of them has. */
function matchIn(sentence, pieces) {
  const whole = plain(sentence);
  const same = pieces.find((piece) => plain(piece).includes(whole));
  if (same !== undefined) return { missing: [], pieces: [same], verbatim: true };
  let missing = [...new Set(wordsOf(sentence))];
  const chosen = [];
  const wordSets = pieces.map((piece) => ({ piece, words: new Set(wordsOf(piece)) }));
  while (missing.length > 0 && chosen.length < MAX_PIECES) {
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
    .filter((word) => word !== '' && !JOINING_WORDS.has(word));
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

/** A text as it stands in the source, with `${name}` for what is known only at run time. */
export const shown = (text) =>
  text.replaceAll(OPEN, '${').replaceAll(CLOSE, '}').replaceAll(OPAQUE, '');
