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

/** The functions whose `fix` isn't on an error, so `--final` allows it. See "Types and options" in projects/delete-error-fix/spec.md. */
const NOT_ON_AN_ERROR = [
  'packages/3-targets/postgres/1-target/src/core/migrations/planner.ts#postgresNamespaceRenameRefusal',
];

/**
 * Compares what the errors of two versions advise. `before` and `after` map file paths to texts, `moved` is the list `moved` of a file `advice-moved/<name>.json`.
 *
 * `missing` are the sentences of a `fix` in the old version that no error in the same place says in the new one, `used` the entries of `moved` that explain a sentence which would otherwise be missing, and `toRead` the places whose meaning a person has to compare.
 */
export function compareAdvice(before, after, moved = [], { final = false } = {}) {
  const old = new Places(new Sources(before));
  const current = new Places(new Sources(after));
  const result = {
    problems: [],
    missing: [],
    toRead: [],
    used: new Set(),
    counts: { places: 0, converted: 0, withEntry: 0, needEntry: 0 },
  };
  const unreadable = [
    [old, 'old version', "The old version can't change, so teach the script to read it."],
    [current, 'new version', 'Write the text where the error is raised, or in a constant.'],
  ];
  for (const [version, name, whatToDo] of unreadable) {
    for (const { line, text } of version.unfollowed) {
      result.problems.push(
        `${line} (${name}): the script can't work out the text of this advice from the code: ${shown(text)}. ${whatToDo} The check fails until the script can read it.`,
      );
    }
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
  listPlaces(old, current, moved, result);
  return result;
}

export const nameOf = (key) => key.split('#')[1];

const outermost = ({ where }) => where.at(-1);
const withoutPath = (key) => key.replace(/(#[^.]+)\..*$/, '$1');

/**
 * Finds the new entries that stand where an old entry stood. It looks in the same function, then in the same property of a constant, then in the same constant, and stops at the first that has any. If the old declaration is gone, it may have been renamed, so this uses the new declaration in that file whose name shares the most words with the old name.
 */
function inSamePlace(entry, entries, { old, current }) {
  const key = outermost(entry);
  const steps = [
    ({ where }) => where.includes(key) || isReadWithoutCaller(where, entry.where),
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

/** Both are lists: the function that raises the error, its caller, that one's caller, and so on. Whether `where` is only the start of `other`. Advice read at `where` depends on none of the callers that it leaves out, so it holds for `other` too. */
const isReadWithoutCaller = (where, other) =>
  where.length < other.length && where.every((key, i) => key === other[i]);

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

/**
 * Some functions build an error from another one and copy its `fix`. In the new version, such an error must copy `nextActions`. The one exception is an error that isn't converted yet: it copied only `fix` in the old version, and still does. For each function, the check compares how many errors must copy `nextActions` with how many do, so it also notices when only one of several doesn't.
 */
function checkCopies(old, current, result) {
  const passesOn = (entry) => /\.nextActions\b/.test(entry.source) || entry.texts.some(isCopy);
  const copiesFix = ({ texts }) => texts.some(isCopy);
  const functions = Map.groupBy(old.fixes.filter(copiesFix), ({ where }) => where[0]);
  for (const [key, copies] of functions) {
    // A function that has no advice of its own any more can have handed it to a helper.
    const itself = ({ where }) => where[0] === key;
    const isThere = [...current.fixes, ...current.nextActions, ...current.spreads].some(itself)
      ? itself
      : ({ where }) => where.includes(key);
    const errorsOf = (entries) => new Set(entries.filter(isThere).map(({ raisedAt }) => raisedAt));
    const passed = errorsOf(old.nextActions.filter(passesOn));
    const passing = errorsOf([...current.nextActions.filter(passesOn), ...current.spreads]);
    const copied = errorsOf(copies);
    const mayWait = [...copied].filter((error) => !passed.has(error)).length;
    const waiting = [...errorsOf(current.fixes.filter(copiesFix))].filter(
      (error) => !passing.has(error),
    ).length;
    const forgotten = copied.size - passing.size - Math.min(waiting, mayWait);
    if (forgotten <= 0) continue;
    result.problems.push(
      copied.size === 1
        ? `${copies[0].line}: ${nameOf(key)} builds an error from another one, but drops that error's nextActions. Pass them on.`
        : `${copies[0].line}: ${nameOf(key)} builds errors from other ones in ${copied.size} places, but drops their nextActions in ${forgotten} of them. Pass them on.`,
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
    converted: placesWith('said', 'moved', 'missing'),
    withEntry: placesWith('moved'),
    needEntry: placesWith('missing'),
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
  const records = new Set();
  let isSaidByItself = false;
  if (kept.size + found.size < errors.size) {
    for (const candidate of candidates) {
      if (found.has(candidate.error)) continue;
      const match = matchWithoutCaller(sentence, entry, candidate, moved);
      if (match === undefined) continue;
      // The function writes this sentence itself, so the errors of all its callers have it, and one match is enough.
      isSaidByItself = true;
      if (match.record !== undefined) records.add(match.record);
    }
  }
  const isFound = isSaidByItself || kept.size + found.size >= errors.size;
  if (isFound && records.size === 0) {
    group.state = 'said';
    return;
  }
  if (!isFound) records.clear();
  const own = isFound ? undefined : recordOf(moved, sentence, outermost(entry));
  if (own !== undefined) records.add(own);
  const line = `${entry.line} (${entry.where.join(' <- ')})`;
  if (records.size === 0) {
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
  const saidBy = new Map(
    candidates.map((candidate) => [
      candidate,
      [
        ...candidate.lists.flat(2),
        ...candidate.said.flat(),
        ...candidate.where.flatMap((key) => current.saidWhereUsed(key).flat(2)),
      ].map(plain),
    ]),
  );
  // If the new actions were read without the callers, that one reading covers the errors of every caller, so all of them count.
  const errorsWith = (now) => {
    const having = candidates.filter((candidate) =>
      saidBy.get(candidate).some((text) => text.includes(plain(now))),
    );
    return having.some(({ where }) => where.length < entry.where.length)
      ? errors.size
      : new Set(having.map(({ error }) => error)).size;
  };
  for (const record of records) {
    result.used.add(record);
    for (const now of [record.now].flat()) {
      const having = errorsWith(now);
      if (having === 0) {
        result.problems.push(
          `${line}: the entry in advice-moved/ for "${shown(sentence)}" says that this advice is now "${now}", but the new version doesn't have that text here. Correct "now" in the entry.`,
        );
      } else if (having < errors.size - kept.size) {
        result.problems.push(
          `${line}: ${errors.size} errors said "${shown(sentence)}" here, and the entry in advice-moved/ says that this advice is now "${now}", but only ${having} of the new ones have that text.`,
        );
      }
    }
  }
}

/** The entry of advice-moved/ for a sentence. */
const recordOf = (moved, sentence, key) =>
  moved.find(
    (item) =>
      recordedSentence(item.sentence).test(plain(sentence)) &&
      (item.where === undefined || item.where === key),
  );

/** Matches the old sentence that an entry names. `…` in it stands for anything, so that one entry holds for a sentence that the code gives in many forms, such as with other commands. */
const recordedSentence = remembering(
  (sentence) =>
    new RegExp(
      `^${plain(sentence)
        .split('…')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`,
      's',
    ),
);

/**
 * Compares an old sentence with the new actions, both read without the values that a caller of the function passes. Gives `{}` if the actions say it, `{ record }` if only an entry of advice-moved/ accounts for it, and otherwise `undefined`. The script may have read the old `fix` with the values that one caller passes, and the new actions without them. A value known only at run time then has another placeholder in each, so equal sentences don't match.
 *
 * It works only for a sentence whose words the function itself writes. Words that the caller passes are only a placeholder in this reading, so it can't show whether the new actions still have them.
 */
function matchWithoutCaller(sentence, entry, candidate, moved) {
  const reading = entry.readings.find(
    ({ where }) =>
      where.length === candidate.where.length &&
      where.every((key, i) => key === candidate.where[i]),
  );
  if (reading === undefined) return undefined;
  const texts = reading.texts.filter((text) => !isCopy(text));
  const own = [...new Set(texts.flatMap(sentencesOf))].filter((other) =>
    differsOnlyInPlaceholders(other, sentence),
  );
  const forms = formsOf(candidate, candidate.said);
  const isSaid = own.some((other) => {
    const always = texts.every((text) => sentencesOf(text).includes(other));
    return matchInForms(other, forms, always)?.missing.length === 0;
  });
  if (isSaid) return {};
  const record = own
    .map((other) => recordOf(moved, other, reading.where.at(-1)))
    .find((entry) => entry !== undefined);
  return record && { record };
}

/** Whether `sentence` is `own` with other placeholders: the same words in the same order, and only placeholders or punctuation where `own` has a placeholder. False if `own` has no words outside its placeholders, because it would match too much. */
function differsOnlyInPlaceholders(own, sentence) {
  const pieces = own.split(PLACEHOLDER_ONLY);
  if (!pieces.some((piece) => /[A-Za-z]/.test(piece))) return false;
  let at = 0;
  const between = [];
  for (const [i, piece] of pieces.entries()) {
    const last = i === pieces.length - 1;
    const found = last ? sentence.length - piece.length : sentence.indexOf(piece, at);
    if (found < at || !sentence.startsWith(piece, found)) return false;
    between.push(sentence.slice(at, found));
    at = found + piece.length;
  }
  return !between.some((text) => /[A-Za-z]/.test(text.replace(PLACEHOLDER_ONLY, '')));
}

/**
 * Lists the places whose advice a person has to compare, because the script can't tell whether the meaning is the same. Only a place is left out whose old advice was one text without a condition, and whose new actions say exactly its sentences, each as a whole and in the same order, without a condition either. Advice that stands apart from its error, such as in a constant, is always listed.
 */
function listPlaces(old, current, moved, result) {
  const versions = { old, current };
  const places = new Map();
  const unchanged = notConverted(old, current);
  for (const entry of old.fixes) {
    if (unchanged.has(entry)) continue;
    const was = entry.forms.filter(({ parts }) => !parts.every(({ text }) => isCopy(text)));
    if (was.length === 0) continue;
    const same = pairOf(entry, old.fixes, inSamePlace(entry, current.fixes, versions));
    const there = inSamePlace(entry, [...current.nextActions, ...current.constants], versions);
    const paired = pairOf(entry, old.fixes, there);
    const now = paired.length > 0 ? paired : same.length > 0 ? same : there;
    const forms = now.flatMap((candidate) =>
      candidate.forms.filter(
        ({ parts }) => parts.length === 0 || !parts.every(({ text }) => isCopy(text)),
      ),
    );
    const conditional = hasCondition(was) || hasCondition(forms);
    // A function can raise several errors with the same call, or return different advice from several places. Then only the conditions around each call or `return` tell them apart. A person has to compare those conditions, so such a place is always listed.
    const apart = entry.raisedBy === '' || now.length > 1 || isOneOfSeveral(entry, old.fixes);
    const saidAsBefore =
      now.length === 1 &&
      !conditional &&
      !apart &&
      sameSentences(was[0].parts, forms[0]?.parts ?? []);
    if (saidAsBefore) continue;
    const place = {
      line: entry.line,
      where: entry.where,
      now: [
        ...new Map(
          now.map(({ line, standsUnder }) => [
            line,
            { line, standsUnder: apart ? standsUnder : [] },
          ]),
        ).values(),
      ],
      standsUnder: apart ? entry.standsUnder : [],
      conditional: conditional || (apart && [entry, ...now].some((e) => e.standsUnder.length > 0)),
      uncertain: new Set(now.map(({ line }) => line)).size > 1,
      before: was,
      after: forms,
      added: addedBeside(entry, now, versions),
      recorded: moved.filter(
        (item) =>
          (item.where === undefined || item.where === outermost(entry)) &&
          entry.texts.some((text) =>
            sentencesOf(text).some((s) => recordedSentence(item.sentence).test(plain(s))),
          ),
      ),
    };
    // A helper is listed once for all callers whose advice didn't change, and once for all callers whose advice changed in the same way.
    const texts = (forms) => forms.flatMap(({ parts }) => parts);
    const sameText = now.length === 1 && sameSentences(texts(was), texts(forms));
    const compared = sameText
      ? [was, forms].map((all) =>
          all.map(({ when, parts }) => [when, parts.map((part) => part.when)]),
        )
      : [was, forms, place.added];
    const key = `${entry.line} ${sameText} ${compared.map(namesLeftOut).join(' ')}`;
    const known = places.get(key);
    if (known === undefined) places.set(key, { ...place, callers: [] });
    else
      known.callers.push({
        where: entry.where,
        says: sameText ? texts(was).map(({ said }) => said) : [],
      });
  }
  result.toRead = [...places.values()];
}

/** The entries of the old version whose `fix` the new one still has, with the same texts and conditions, as often as before. */
function notConverted(old, current) {
  const sign = ({ where, raisedBy, forms }) => JSON.stringify([where, raisedBy, forms]);
  const now = Map.groupBy(current.fixes, sign);
  return new Set(
    [...Map.groupBy(old.fixes, sign)]
      .filter(([key, entries]) => (now.get(key)?.length ?? 0) >= entries.length)
      .flatMap(([, entries]) => entries),
  );
}

const isAlike = (a, b) => a.raisedBy === b.raisedBy && outermost(a) === outermost(b);

const isOneOfSeveral = (entry, entries) =>
  new Set(entries.filter((other) => isAlike(entry, other)).map(({ line }) => line)).size > 1;

/**
 * Finds the new entries for the same error. Errors raised by the same call are paired by their order in the file. Advice that a function returns, instead of raising an error with it, is paired with the new entry that has the most of the old advice's words. If that leaves several, it returns all of them, for the reader to tell apart.
 */
function pairOf(entry, siblings, there) {
  // One caller's advice is compared with what the same caller gets.
  const path = entry.where.join(' ');
  const onSamePath = there.filter(({ where }) => where.join(' ') === path);
  const candidates = onSamePath.length > 0 ? onSamePath : there;
  const alike = candidates.filter(({ raisedBy }) => raisedBy === entry.raisedBy);
  if (alike.length === 0) return candidates;
  if (entry.raisedBy === '') {
    const sentences = entry.texts.filter((text) => !isCopy(text)).flatMap(sentencesOf);
    const missing = alike.map((candidate) => {
      const pieces = [
        ...candidate.texts,
        ...candidate.lists.flat(2),
        ...candidate.said.flat().flatMap(sentencesOf),
      ].map((text) => [text]);
      return sentences.reduce((sum, sentence) => sum + matchIn(sentence, pieces).missing.length, 0);
    });
    const least = Math.min(...missing);
    const best = alike.filter((_, i) => missing[i] === least);
    return best.length === 1 ? best : alike;
  }
  const inOrder = (entries) => entries.toSorted((a, b) => lineNumber(a) - lineNumber(b));
  const before = inOrder(
    siblings.filter((other) =>
      onSamePath.length > 0
        ? other.where.join(' ') === path && other.raisedBy === entry.raisedBy
        : isAlike(entry, other),
    ),
  );
  return alike.length === before.length ? [inOrder(alike)[before.indexOf(entry)]] : alike;
}

const lineNumber = ({ line }) => Number(line.split(':').at(-1));

function sameSentences(before, after) {
  const sentences = (parts) => parts.flatMap(({ text }) => sentencesOf(text)).map(plain);
  return JSON.stringify(sentences(before)) === JSON.stringify(sentences(after));
}

const hasCondition = (forms) =>
  new Set(forms.map((form) => namesLeftOut(form.parts.map(({ text }) => text)))).size > 1 ||
  forms.some(
    ({ when, parts }) =>
      when !== undefined ||
      parts.some((part) => part.when !== undefined || part.said !== part.text),
  );

const namesLeftOut = (value) => withoutNames(JSON.stringify(value)).replace(/\{bin\}[^"⟧]*/g, '…');

/** The sentences that `why` or the message has gained: those that moved there from the old `fix`, and those that no error in this file said before. `always` says whether every form of that text has the sentence. */
function addedBeside(entry, now, { old, current }) {
  const beside = (version, { said, where }) =>
    said.length > 0 ? said : where.flatMap((key) => version.saidWhereUsed(key)).flat();
  const sign = (sentence) => plain(withoutNames(sentence));
  const file = entry.line.split(':')[0];
  const saidBefore = remembered(old, file, () =>
    old.fixes
      .filter(({ line }) => line.startsWith(`${file}:`))
      .flatMap((other) => [...other.said, ...beside(old, { ...other, said: [] })])
      .flat()
      .flatMap(sentencesOf)
      .map(sign),
  );
  const ownBefore = new Set(beside(old, entry).flat().flatMap(sentencesOf).map(sign));
  const advice = new Set(entry.texts.flatMap(sentencesOf).map(sign));
  const added = new Map();
  for (const texts of now.flatMap((candidate) => beside(current, candidate))) {
    for (const sentence of texts.flatMap(sentencesOf)) {
      const key = sign(sentence);
      if (added.has(key) || ownBefore.has(key)) continue;
      if (saidBefore.has(key) && !advice.has(key)) continue;
      const always = texts.every((text) => sentencesOf(text).some((other) => sign(other) === key));
      added.set(key, { sentence, always });
    }
  }
  return [...added.values()];
}

const saidInFile = new WeakMap();

/** What the errors of a file said, collected once for each version. */
function remembered(version, file, collect) {
  const files = saidInFile.get(version) ?? new Map();
  saidInFile.set(version, files);
  if (!files.has(file)) files.set(file, new Set(collect()));
  return files.get(file);
}

/**
 * The forms of an error, each as a list of pieces: one for each action, and one for each sentence of `why` and of the message. A piece is the list of texts that it can be, of which an error has only one. The list of actions, `why` and the message can each differ by condition, and the script doesn't know which alternatives go together. So it builds only enough forms for each alternative to occur at least once, not every combination.
 */
function formsOf({ lists }, said) {
  const own = lists.filter((list) => !list.flat().every(isCopy));
  const sentences = (text) => sentencesOf(text).map((sentence) => [sentence]);
  const parts = [own.length === 0 ? [[]] : own, ...said.map((texts) => texts.map(sentences))];
  const count = Math.max(...parts.map((part) => part.length));
  return Array.from({ length: count }, (_, i) => parts.flatMap((part) => part[i % part.length]));
}

/** Looks for a sentence in the forms of an error. If the old error always said it, every form must; otherwise one is enough. When it isn't found, gives the closest match. */
function matchInForms(sentence, forms, always) {
  const matches = forms.map((pieces) => matchIn(sentence, pieces));
  const failed = matches.filter(({ missing }) => missing.length > 0);
  if (failed.length > 0 && (always || failed.length === matches.length)) {
    return failed.reduce((a, b) => (b.missing.length < a.missing.length ? b : a));
  }
  return matches.find(({ missing }) => missing.length === 0);
}

/** Which texts say a sentence, one of each piece at most, and which of its words none of them has. */
function matchIn(sentence, pieces) {
  const whole = plain(sentence);
  const same = pieces.flat().find((text) => plain(text).includes(whole));
  if (same !== undefined) return { missing: [], pieces: [same] };
  let missing = [...new Set(wordsOf(sentence))];
  const chosen = [];
  let left = pieces.map((texts) => texts.map((text) => ({ text, words: wordSetOf(text) })));
  while (missing.length > 0 && chosen.length < partsOf(sentence)) {
    let best = { count: 0 };
    for (const piece of left) {
      for (const { text, words } of piece) {
        const count = missing.filter((word) => words.has(word)).length;
        if (count > best.count) best = { count, text, words, piece };
      }
    }
    if (best.count === 0) break;
    missing = missing.filter((word) => !best.words.has(word));
    chosen.push(best.text);
    left = left.filter((piece) => piece !== best.piece);
  }
  return { missing, pieces: chosen };
}

/** How many actions a sentence can become: one for each command, address or alternative it has. */
function partsOf(sentence) {
  const code = (sentence.match(/`[^`]+`|https?:/g) ?? []).length;
  const alternatives = (sentence.match(/;|,? (?:or|then) |, and /g) ?? []).length;
  return Math.min(MAX_PIECES, 1 + Math.max(code - 1, 0) + alternatives);
}

const PLACEHOLDER = new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`, 'g');
/** Without a group, so that `split` leaves the placeholders out. */
const PLACEHOLDER_ONLY = new RegExp(`${OPEN}[^${CLOSE}]*${CLOSE}`, 'g');

/** Remembers what a function gave for a text, since the same texts are compared many times. */
function remembering(read) {
  const known = new Map();
  return (text) => {
    if (!known.has(text)) known.set(text, read(text));
    return known.get(text);
  };
}

/** The sentences of a text. A placeholder is one word, whatever its name has in it. */
export const sentencesOf = remembering((text) => {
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
});

const wordsOf = remembering((text) =>
  text
    .replace(PLACEHOLDER, (placeholder) => placeholder.replace(/\s+/g, '·'))
    .replaceAll('{bin}', 'prisma')
    .split(/\s+/)
    .map((word) => word.replace(/^[`"'(),.;:!?→[\]]+|[`"'(),.;:!?[\]]+$/g, '').toLowerCase())
    .filter((word) => word !== '' && !JOINING_WORDS.has(word))
    .map(withoutEnding),
);

const wordSetOf = remembering((text) => new Set(wordsOf(text)));

/** A verb has another ending in a label ("this applies ...") than in the middle of a sentence ("after applying ..."). */
function withoutEnding(word) {
  if (!/^[a-z]{5,}$/.test(word)) return word;
  return word
    .replace(/(ies|ying)$/, 'y')
    .replace(/(?<!s)s$/, '')
    .replace(/ing$/, '')
    .replace(/e$/, '');
}

/** Normalizes a text for comparison: ignores case, backticks, spacing, the last full stop or colon, and `{bin}` versus `prisma`. */
const plain = remembering((text) =>
  shown(text)
    .replaceAll('{bin}', 'prisma')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.:]$/, '')
    .toLowerCase(),
);

/** Replaces commands and names with `…`, so that sentences that differ only in those are equal. */
export const withoutNames = (sentence) =>
  sentence.replace(/`[^`]*`/g, '`…`').replace(PLACEHOLDER, '…');

/** A text as it stands in the source, with `${name}` for what is known only at run time. */
export const shown = (text) =>
  text.replaceAll(OPEN, '${').replaceAll(CLOSE, '}').replaceAll(OPAQUE, '');
