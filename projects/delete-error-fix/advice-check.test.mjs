import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { compareAdvice, shown } from './advice-check/compare.mjs';
import { main, printToRead } from './advice-check.mjs';

const FILE = 'packages/a/src/errors.ts';

function check(before, now, moved = [], options = {}) {
  const files = (source) => new Map([[FILE, source]]);
  const { missing, problems, toRead, used } = compareAdvice(
    files(before),
    files(now),
    moved,
    options,
  );
  return {
    missing: missing.map(({ sentence }) => shown(sentence)),
    problems,
    toRead: toRead.length,
    used: used.size,
  };
}

const NOTHING_LOST = { missing: [], problems: [], toRead: 0, used: 0 };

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
      toRead: 1,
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
      { ...NOTHING_LOST, toRead: 1 },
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

describe('the list for the reader', () => {
  const action = (label) => `{ kind: 'user-choice', label: '${label}' }`;
  const error = (advice) =>
    `export function errorOne(x: boolean) { return structuredError('A.B', 'One', { ${advice} }); }`;
  const listed = (fix, nextActions) => {
    const lines = [];
    const files = (source) => new Map([[FILE, source]]);
    const result = compareAdvice(
      files(error(`fix: ${fix}`)),
      files(error(`nextActions: ${nextActions}`)),
    );
    assert.deepEqual([result.missing, result.problems], [[], []]);
    printToRead(result.toRead, (line) => lines.push(line));
    return lines.join('\n');
  };

  it('leaves out advice that is the same, sentence by sentence and in the same order', () => {
    assert.equal(listed("'Restore the file.'", `[${action('Restore the file')}]`), '');
    assert.equal(
      listed(
        "'Stop the server. Delete it.'",
        `[${action('Stop the server')}, ${action('Delete it')}]`,
      ),
      '',
    );
    assert.equal(
      listed("'Stop the server. Delete it.'", `[${action('Stop the server. Delete it.')}]`),
      '',
    );
  });

  it('has advice that now says the opposite, or has a new condition in its label', () => {
    const opposite = listed(
      "'Restore the file from version control.'",
      `[${action('Do not restore the file from version control')}]`,
    );
    assert.match(
      opposite,
      /- Restore the file from version control\.\n.*\+ Do not restore the file/s,
    );
    assert.match(
      listed(
        "'Delete the database.'",
        `[${action('If the migration is applied, delete the database')}]`,
      ),
      /- Delete the database\.\n.*\+ If the migration is applied, delete/s,
    );
  });

  it('has two branches with their conditions, so that a swap shows', () => {
    const swapped = listed(
      "x ? 'Restore the file.' : 'Delete the folder.'",
      `[{ kind: 'user-choice', label: x ? 'Delete the folder' : 'Restore the file' }]`,
    );
    assert.match(swapped, /- \[when x\]\n {4}- Restore the file\./);
    assert.match(swapped, /\+ \[when x\] Delete the folder/);
    assert.match(swapped, /\+ \[when not \(x\)\] Restore the file/);
    assert.match(swapped, /^Advice with conditions, 1 to read/);
  });

  it('has an action that depends on a condition, however the list is built', () => {
    const fix = "'Restore the file. Delete the folder.'";
    const spread = `[${action('Restore the file')}, ...(x ? [${action('Delete the folder')}] : [])]`;
    assert.match(listed(fix, spread), /\+ Restore the file\n {4}\+ \[when x\] Delete the folder/);

    const pushed = `(() => {
      const steps = [${action('Restore the file')}];
      if (x) steps.push(${action('Delete the folder')});
      return steps;
    })()`;
    assert.match(listed(fix, pushed), /\+ \[when x\] Delete the folder/);
  });

  it('has a condition on a part of the old text', () => {
    assert.match(
      listed(
        "`Restore the file.${x ? ' Delete the folder.' : ''}`",
        `[${action('Restore the file')}, ${action('Delete the folder')}]`,
      ),
      /- Restore the file\.⟦when x: {2}Delete the folder\.⟧/,
    );
  });

  it('has advice whose actions come in another order', () => {
    assert.match(
      listed(
        "'Stop the server. Delete it.'",
        `[${action('Delete it')}, ${action('Stop the server')}]`,
      ),
      /\+ Delete it\n {4}\+ Stop the server/,
    );
  });

  it('has a cause that moved to `why`', () => {
    assert.match(
      listed(
        "'No release wrote it. Restore it.'",
        `[${action('Restore it')}], why: 'No release wrote it.'`,
      ),
      /\+ new in the error's `why` or message: No release wrote it\./,
    );
  });

  it('has advice that is returned, with where the function returns it', () => {
    const helper = (first, second) => `
      function advice(x: boolean) {
        if (x) return { ${first} };
        return { ${second} };
      }
      export const errorOne = (x: boolean) => structuredError('A.B', 'One', { why: 'W.', ...advice(x) });`;
    const lines = [];
    const { toRead } = compareAdvice(
      new Map([[FILE, helper("fix: 'Restore the file.'", "fix: 'Delete the folder.'")]]),
      new Map([
        [
          FILE,
          helper(
            `nextActions: [${action('Delete the folder')}]`,
            `nextActions: [${action('Restore the file')}]`,
          ),
        ],
      ]),
    );
    printToRead(toRead, (line) => lines.push(line));
    assert.match(
      lines.join('\n'),
      /- \[reached when x\]\n {4}- Restore the file\.\n {4}\+ \[reached when not \(x\)\]\n {4}\+ Restore the file/,
    );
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

    assert.deepEqual(check(snapshot, lists(`${restore}, ${remove}`)), {
      ...NOTHING_LOST,
      toRead: 1,
    });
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

  describe('and is read with a caller only in the old version', () => {
    const errors = (none, some) => `
      function errorNoPlan(reason: string, name: string | undefined, starts: number) {
        if (starts === 0) return structuredError('A.B', 'None', { ${none} });
        return structuredError('A.B', 'Some', { ${some} });
      }
      export function errorAtCaller(path: string, known: boolean, starts: number) {
        return errorNoPlan('The migration carries no statements.', known ? path : undefined, starts);
      }`;
    const none = "nextActions: [{ kind: 'user-choice', label: reason }]";
    const before = errors(
      'fix: reason',
      "why: 'No plan.', fix: `Delete ${resolve(name)}. ${reason}`",
    );
    const label = (text) => `nextActions: [{ kind: 'user-choice', label: \`${text}\` }]`;
    const reasonInWhy = (text) => errors(none, `why: \`No plan. \${reason}\`, ${label(text)}`);

    it('is compared without the caller when the function itself says it', () => {
      assert.deepEqual(
        check(before, reasonInWhy('Delete ${resolve(name)}')).missing.filter((sentence) =>
          sentence.startsWith('Delete'),
        ),
        [],
      );
      assert.ok(
        check(before, reasonInWhy('Open it')).missing.some((sentence) =>
          sentence.startsWith('Delete'),
        ),
      );
    });
  });

  it('is missing when a caller no longer passes it, whatever an entry says about the parameter', () => {
    const errors = (parameter, first, second) => `
      function errorUnresolved(text: string, ${parameter}) {
        return structuredError('A.B', \`Can not resolve \${text}\`, { ${parameter} });
      }
      export const errorOldName = (text: string) => errorUnresolved(text, ${first});
      export const errorNewName = (text: string) => errorUnresolved(text, ${second});`;
    const choice = (text) => `[{ kind: 'user-choice', label: '${text}' }]`;
    const before = errors('fix', "'Write the old name first.'", "'Choose a free name.'");
    const entry = { sentence: '${fix}', now: '${nextActions}', reason: 'the parameter' };
    const after = (first) => errors('nextActions', first, choice('Choose a free name'));

    assert.deepEqual(check(before, after(choice('Write the old name first')), [entry]).missing, []);
    assert.deepEqual(check(before, after('[]'), [entry]).missing, ['Write the old name first.']);
  });

  it('is counted for each call, so one of two calls in a function that loses it is found', () => {
    const errors = (advice, first, second) => `
      function errorUnresolved(text: string, advice: Advice) {
        return structuredError('A.B', \`Can not resolve \${text}\`, { ${advice} });
      }
      export function resolve(text: string, isOld: boolean) {
        if (isOld) return errorUnresolved(text, ${first});
        return errorUnresolved(text, ${second});
      }`;
    const text = "'Check the names.'";
    const choice = "[{ kind: 'user-choice', label: 'Check the names' }]";
    const before = errors('fix: advice', text, text);

    assert.deepEqual(check(before, errors('nextActions: advice', choice, choice)).missing, []);
    assert.deepEqual(check(before, errors('nextActions: advice', choice, '[]')).missing, [
      'Check the names.',
    ]);
  });

  it('is missing when only texts that never stand together have its words', () => {
    const before = raise("fix: 'Fill in the file; then start the server.'");
    const after = (last) =>
      raise(`nextActions: [
        { kind: 'user-choice', label: file === '' ? 'Fill in the file' : 'Or start the server' },
        ${last}
      ]`);

    assert.deepEqual(check(before, after('')).missing, [
      'Fill in the file; then start the server.',
    ]);
    assert.deepEqual(
      check(before, after("{ kind: 'user-choice', label: 'Then start the server' }")).missing,
      [],
    );
  });

  it('is a problem when it can not be followed', () => {
    const recursive = `
      function advice(n: number): string { return n > 0 ? advice(n - 1) : lookup('Restore it from version control'); }
      export const errorOne = (n: number) => structuredError('A.B', 'One', { fix: advice(n) });`;
    assert.match(check(recursive, recursive).problems[0], /can't work out the text of this advice/);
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
    assert.match(check(copy(both), copy('meta: {}')).problems[0], /drops that error's nextActions/);
    assert.match(
      check(copy('fix: error.fix'), copy('meta: {}')).problems[0],
      /drops that error's nextActions/,
    );
  });
});

describe('two errors that are copied in one function', () => {
  const copies = (first, second) => `
    export function mapError(error: StructuredError) {
      switch (error.code) {
        case 'A.ONE': return errorUnexpected(error.message, { why: error.why, ${first} });
        default: return errorFileNotFound('path', { why: error.why, ${second} });
      }
    }`;
  const fix = "...ifDefined('fix', error.fix)";
  const actions = "...ifDefined('nextActions', error.nextActions)";
  const problems = (before, now) => check(before, now, [], { final: true }).problems;

  it('are both checked, so one that is forgotten is found', () => {
    assert.deepEqual(problems(copies(fix, fix), copies(actions, actions)), []);
    assert.match(
      problems(copies(fix, fix), copies(actions, 'cause: error'))[0],
      /in 2 places, but drops their nextActions in 1 of them/,
    );
    assert.equal(problems(copies(fix, fix), copies('cause: error', actions)).length, 1);
  });

  it('may get their advice through a helper', () => {
    const direct = `export function errorOne(options: Options) {
      return structuredError('A.B', 'One', { fix: options.fix ?? 'Check the file path.' });
    }`;
    const helper = (advice) => `
      function adviceOr(given: Options, own: string) { return ${advice}; }
      export function errorOne(options: Options) {
        return structuredError('A.B', 'One', { ...adviceOr(options, 'Check the file path.') });
      }`;
    assert.deepEqual(check(direct, helper('{ fix: given.fix ?? own }')).problems, []);
    assert.equal(
      check(direct, helper("{ nextActions: [{ kind: 'user-choice', label: own }] }")).problems
        .length,
      1,
    );
  });

  it('may be converted one after the other', () => {
    assert.deepEqual(check(copies(fix, fix), copies(actions, fix)).problems, []);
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
      toRead: 1,
      used: 1,
    });
    assert.match(
      check(FIX, now, [{ ...entry, now: 'Or do nothing' }]).problems[0],
      /doesn't have that text here/,
    );
  });

  it('holds for every form of a sentence when `…` stands for the part that differs', () => {
    const before = raise("fix: file === '' ? 'Run `a` to see it.' : 'Run `b` to see it.'");
    const now = raise("nextActions: [{ kind: 'user-choice', label: 'Look at it' }]");
    const entry = (sentence) => [{ sentence, now: 'Look at it', reason: 'other words' }];

    assert.deepEqual(check(before, now, entry('Run … to see it.')).missing, []);
    assert.deepEqual(check(before, now, entry('Run `a` to see it.')).missing, [
      'Run `b` to see it.',
    ]);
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
