import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { compareAdvice, shown } from './advice-check/compare.mjs';
import { main } from './advice-check.mjs';

const FILE = 'packages/a/src/errors.ts';

function check(before, now, moved = [], options = {}) {
  const files = (source) => new Map([[FILE, source]]);
  const { missing, problems, reworded, used } = compareAdvice(
    files(before),
    files(now),
    moved,
    options,
  );
  return {
    missing: missing.map(({ sentence }) => shown(sentence)),
    problems,
    reworded: reworded.map(({ sentence }) => shown(sentence)),
    used: used.size,
  };
}

const NOTHING_LOST = { missing: [], problems: [], reworded: [], used: 0 };

const raise = (advice, why = "'It is damaged.'") => `
  export function errorDamaged(file: string) {
    return structuredError('CONTRACT.DAMAGED', 'The file is damaged', { why: ${why}, ${advice} });
  }`;

const FIX = raise(
  "fix: 'Restore the file from version control. Or run `{bin} contract emit` to write it again.'",
);
const RESTORE = "{ kind: 'user-choice', label: 'Restore the file from version control' }";
const EMIT = "{ kind: 'run-command', label: 'Or write it again', command: '{bin} contract emit' }";

describe('advice in one error', () => {
  it('is kept when nothing changes', () => {
    assert.deepEqual(check(FIX, FIX), NOTHING_LOST);
  });

  it('is found in the labels and commands of the actions', () => {
    assert.deepEqual(check(FIX, raise(`nextActions: [${RESTORE}, ${EMIT}]`)), {
      ...NOTHING_LOST,
      reworded: ['Or run `{bin} contract emit` to write it again.'],
    });
  });

  it('is missing when one sentence is left out', () => {
    assert.deepEqual(check(FIX, raise(`nextActions: [${EMIT}]`)).missing, [
      'Restore the file from version control.',
    ]);
    assert.deepEqual(check(FIX, raise(`nextActions: [${RESTORE}]`)).missing, [
      'Or run `{bin} contract emit` to write it again.',
    ]);
  });

  it('is missing when only `reason` or `commands` has it, which the command line does not print', () => {
    const hidden =
      "{ kind: 'run-command', label: 'Write it', commands: ['{bin} contract emit'], reason: 'Or run it to write it again' }";
    assert.deepEqual(check(FIX, raise(`nextActions: [${RESTORE}, ${hidden}]`)).missing, [
      'Or run `{bin} contract emit` to write it again.',
    ]);
  });

  it('can move to `why`, but not to a `why` that only some of the errors have', () => {
    const before = raise("fix: 'No release wrote this file. Restore it.'");
    const actions = "nextActions: [{ kind: 'user-choice', label: 'Restore it.' }]";

    assert.deepEqual(
      check(before, raise(actions, "'It is damaged. No release wrote this file.'")),
      NOTHING_LOST,
    );
    assert.deepEqual(
      check(
        before,
        raise(
          actions,
          "file === '' ? 'It is damaged. No release wrote this file.' : 'It is damaged.'",
        ),
      ).missing,
      ['No release wrote this file.'],
    );
  });

  it('is missing when its words are only scattered over other actions', () => {
    const before = raise("fix: 'Delete the snapshot folder.'");
    const now = raise(`nextActions: [
      { kind: 'user-choice', label: 'Delete the row' },
      { kind: 'user-choice', label: 'Restore the snapshot' },
      { kind: 'user-choice', label: 'Open the folder' },
    ]`);
    assert.deepEqual(check(before, now).missing, ['Delete the snapshot folder.']);
  });

  it('is missing in one of two errors when only the other still says it', () => {
    const two = (first, second) => `export function f(a: boolean) {
      if (a) throw structuredError('A.B', 'One', { ${first} });
      throw structuredError('A.B', 'Two', { ${second} });
    }`;
    const fix = "fix: 'Check the names.'";
    const actions = "nextActions: [{ kind: 'user-choice', label: 'Check the names.' }]";

    assert.deepEqual(check(two(fix, fix), two(actions, actions)), NOTHING_LOST);
    assert.deepEqual(check(two(fix, fix), two(actions, 'nextActions: []')).missing, [
      'Check the names.',
    ]);
  });
});

describe('advice that reaches an error through other code', () => {
  const constants = (name, value) => `
    const ${name} = ${value};
    export function errorMissing(snapshot: boolean) {
      return structuredError('CONTRACT.MISSING', 'Missing', { why: 'No version.', ...${name} });
    }`;
  const snapshot = constants(
    'SNAPSHOT_REMAKE_ADVICE',
    `{ fix: 'Restore it from version control. Or delete its folder.', nextActions: [{ kind: 'user-choice', label: 'Restore it from version control' }] }`,
  );

  it('is missing when a constant loses its `fix` and gets no new actions', () => {
    const now = constants(
      'SNAPSHOT_REMAKE_ADVICE',
      "{ nextActions: [{ kind: 'user-choice', label: 'Restore it from version control' }] }",
    );
    assert.deepEqual(check(snapshot, now).missing, ['Or delete its folder.']);
  });

  it('is found in a list of actions with a new name in the same file, and not in another list there', () => {
    const lists = (snapshotActions) => `
      const REMAKE_ACTIONS: readonly NextAction[] = [{ kind: 'user-choice', label: 'Or delete its folder' }];
      const SNAPSHOT_REMAKE_ACTIONS: readonly NextAction[] = [${snapshotActions}];
      export function errorMissing(snapshot: boolean) {
        return structuredError('CONTRACT.MISSING', 'Missing', {
          why: 'No version.', nextActions: snapshot ? SNAPSHOT_REMAKE_ACTIONS : REMAKE_ACTIONS });
      }`;
    const restore = "{ kind: 'user-choice', label: 'Restore it from version control' }";
    const remove = "{ kind: 'user-choice', label: 'Or delete its folder' }";

    assert.deepEqual(check(snapshot, lists(`${restore}, ${remove}`)), NOTHING_LOST);
    assert.deepEqual(check(snapshot, lists(restore)).missing, ['Or delete its folder.']);
  });

  it('is followed through the parameter of a helper to each caller', () => {
    const helper = (parameter, property, one, two) => `
      function refuse(why: string, ${parameter}) {
        return structuredError('A.B', 'Refused', { why, ${property} });
      }
      export const errorOne = () => refuse('One.', ${one});
      export const errorTwo = () => refuse('Two.', ${two});`;
    const before = helper(
      'fix: string',
      'fix',
      "'Check the first name.'",
      "'Check the second name.'",
    );
    const action = (label) => `[{ kind: 'user-choice', label: '${label}' }]`;
    const now = (two) =>
      helper(
        'nextActions: readonly NextAction[]',
        'nextActions',
        action('Check the first name.'),
        action(two),
      );

    assert.deepEqual(check(before, now('Check the second name.')), NOTHING_LOST);
    assert.deepEqual(check(before, now('Check it.')).missing, ['Check the second name.']);
  });

  it('is a problem when it can not be followed', () => {
    const recursive = `
      function advice(n: number): string { return n > 0 ? advice(n - 1) : lookup('Restore it from version control'); }
      export const errorOne = (n: number) => structuredError('A.B', 'One', { fix: advice(n) });`;
    assert.match(check(recursive, recursive).problems[0], /can't follow this advice/);
  });

  it('is a problem when an error that is copied loses its next actions', () => {
    const copy = (fields) => `
      export function withPath(error: StructuredError) {
        return structuredError(error.code, error.message, { why: error.why, ${fields} });
      }`;
    const both = "...ifDefined('fix', error.fix), ...ifDefined('nextActions', error.nextActions)";

    assert.deepEqual(
      check(copy(both), copy("...ifDefined('nextActions', error.nextActions)")),
      NOTHING_LOST,
    );
    assert.match(
      check(copy(both), copy('meta: {}')).problems[0],
      /no longer passes its nextActions on/,
    );
    assert.match(check(copy('fix: error.fix'), copy('meta: {}')).problems[0], /no longer passes/);
  });
});

describe('--final', () => {
  it('finds a `fix` that is left, also one that is added with Object.assign', () => {
    const assigned = `export function errorOne() {
      return Object.assign(structuredError('A.B', 'One'), { fix: 'Restore it.' });
    }`;
    assert.match(check(FIX, FIX, [], { final: true }).problems[0], /still has `fix`/);
    assert.match(check(assigned, assigned, [], { final: true }).problems[0], /still has `fix`/);
    assert.deepEqual(
      check(FIX, raise(`nextActions: [${RESTORE}, ${EMIT}]`), [], { final: true }).problems,
      [],
    );
  });
});

describe('advice that moved to other words', () => {
  const now = raise(
    `nextActions: [${RESTORE}, { kind: 'user-choice', label: 'Or emit the contract anew' }]`,
  );
  const entry = {
    sentence: 'Or run `{bin} contract emit` to write it again.',
    now: 'Or emit the contract anew',
    reason: 'shorter',
  };

  it('needs an entry whose new text is there', () => {
    assert.equal(check(FIX, now).missing.length, 1);
    assert.deepEqual(check(FIX, now, [entry]), {
      missing: [],
      problems: [],
      reworded: [entry.sentence],
      used: 1,
    });
    assert.match(
      check(FIX, now, [{ ...entry, now: 'Or do nothing' }]).problems[0],
      /text that isn't there/,
    );
  });

  it('holds only where the entry says', () => {
    assert.equal(check(FIX, now, [{ ...entry, where: `${FILE}#errorOther` }]).missing.length, 1);
    assert.equal(check(FIX, now, [{ ...entry, where: `${FILE}#errorDamaged` }]).missing.length, 0);
  });
});

describe('the command', () => {
  const folder = mkdtempSync(join(tmpdir(), 'advice-check-'));
  after(() => rmSync(folder, { recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd: folder }).toString().trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const commit = (files) => {
    for (const [name, source] of Object.entries(files))
      write(`packages/${name}/src/errors.ts`, source);
    git('add', '.');
    git(
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-q',
      '-m',
      'x',
    );
    return git('rev-parse', 'HEAD');
  };
  const run = (...args) => {
    const lines = [];
    const code = main(args, {
      repository: folder,
      records: join(folder, 'advice-moved'),
      print: (line) => lines.push(line),
    });
    return { code, text: lines.join('\n') };
  };

  it('checks each slice with its own file of moved advice', () => {
    git('init', '-q');
    const error = (advice) =>
      `export const errorOne = () => structuredError('A.B', 'One', { ${advice} });`;
    const start = commit({ a: error("fix: 'Restore it.'"), b: error("fix: 'Delete it.'") });
    const label = (text) => error(`nextActions: [{ kind: 'user-choice', label: '${text}' }]`);
    const first = commit({ a: label('Bring back') });
    const second = commit({ b: label('Remove') });
    const record = (before, now, sentence, text) =>
      JSON.stringify({ before, after: now, moved: [{ sentence, now: text, reason: 'shorter' }] });
    write('advice-moved/first.json', record(start, first, 'Restore it.', 'Bring back'));
    write('advice-moved/second.json', record(first, second, 'Delete it.', 'Remove'));

    assert.equal(run('--slice', 'first').code, 0);
    assert.equal(run('--slice', 'second').code, 0);
    assert.equal(run('--before', first, '--after', second, '--slice', 'second').code, 0);
    assert.match(run('--before', first, '--after', second).text, /does not say[\s\S]*Delete it/);
    const wrong = run('--before', first, '--after', second, '--slice', 'first');
    assert.equal(wrong.code, 1);
    assert.match(wrong.text, /first\.json: this entry isn't needed: Restore it\./);
  });

  it('gives its help without the commits', () => {
    assert.equal(run().code, 2);
    assert.match(run('--help').text, /^Usage/);
  });
});
