import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BIOME_BIN = join(REPO_ROOT, 'node_modules', '.bin', 'biome');
const RUNTIME_FILE = 'packages/2-sql-family/5-runtime/src/file.ts';

let directory;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'per-call-hidden-class-'));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** The lines of `source` the plugin reports when it is the content of `path`. */
function reportedLines(source, path = RUNTIME_FILE) {
  const file = join(directory, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  const { stdout, stderr } = spawnSync(
    BIOME_BIN,
    [
      'lint',
      '--config-path',
      join(REPO_ROOT, 'biome.jsonc'),
      '--vcs-enabled=false',
      '--reporter=json',
      '.',
    ],
    { cwd: directory, encoding: 'utf-8' },
  );
  assert.notEqual(stdout, '', stderr);
  return JSON.parse(stdout)
    .diagnostics.filter(
      ({ category, message }) =>
        category === 'plugin' && message.startsWith('no-per-call-hidden-class: '),
    )
    .map(({ location }) => location.start.line);
}

const GETTER = `export const make = (value: number) => ({
  get current() {
    return value;
  },
});
`;

describe('no-per-call-hidden-class', () => {
  it('reports getters and setters in object literals', () => {
    const setter = 'export const sink = {\n  set last(_value: number) {},\n};\n';
    assert.deepEqual(reportedLines(GETTER + setter), [2, 7]);
  });

  it('reports generator functions created inside a function', () => {
    const source = `export function rows(value: number) {
  const expression = async function* () {
    yield value;
  };
  function* declaration() {
    yield value;
  }
  return { expression, declaration, *method() { yield value; } };
}
export class Rows {
  rows = async function* () {};
}
export const arrow = (value: number) => function* () { yield value; };
`;
    assert.deepEqual(reportedLines(source), [2, 5, 8, 11, 13]);
  });

  it('reports getters written inline in a descriptor inside a function', () => {
    const source = `export function make(target: object, value: number) {
  Object.defineProperty(target, 'arrow', { get: () => value });
  Object.defineProperty(target, 'method', {
    get() {
      return value;
    },
  });
  return Object.defineProperties(target, {
    several: {
      set: function (_value: number) {},
    },
  });
}
export const inherit = (value: number) => Object.create({}, { x: { get: () => value } });
export function reflect(target: object, value: number) {
  Reflect.defineProperty(target, 'x', { get: () => value });
}
`;
    assert.deepEqual(reportedLines(source), [2, 4, 10, 14, 16]);
  });

  it('reports functions assigned straight to a property inside a function', () => {
    const source = `type Target = { run?: unknown; [key: string]: unknown };
export function assign(target: Target, name: string, value: number) {
  target.run = () => value;
  target[name] = function () {
    return value;
  };
  target.run ??= async () => value;
}
export class Rows {
  #run: () => unknown;
  constructor(value: number) {
    this.#run = () => value;
  }
}
export const arrow = (target: Target) => (target.run = () => target);
export function wrapped(target: Target, value: number) {
  target.run = (() => value) satisfies () => number;
  target.run = (() => value) as () => number;
  // biome-ignore format: the parentheses are what is tested
  target.run = (() => value);
}
`;
    assert.deepEqual(reportedLines(source), [3, 4, 7, 12, 15, 17, 18, 20]);
  });

  it('accepts a function that has a name before it is assigned, and one assigned at module level', () => {
    const source = `type Target = { run?: unknown; made?: unknown };
export const once: Target = {};
once.run = () => 1;
export class Rows {
  run = () => 1;
}
export function assign(target: Target, value: number, given: () => number) {
  const run = () => value;
  target.run = run;
  target.made = given;
  target.made = [value].map((one) => () => one);
  target.made = run satisfies () => number;
  let settle = () => {};
  settle = () => {};
  return { run: () => value, settle };
}
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('accepts a shared getter function, a plain value and a descriptor at module level', () => {
    const source = `const shared = () => 1;
export const once = Object.defineProperty({}, 'one', { get: () => 1 });
export function make(value: number) {
  const target = Object.defineProperty({}, 'shared', { get: shared });
  return Object.defineProperty(target, 'plain', { value: () => value });
}
export const store = (value: number) => ({ get: () => value });
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('accepts a function named get inside the value of a data property', () => {
    const source = `export function make(value: number) {
  const one = Object.defineProperty({}, 'x', { value: { get: () => value } });
  const two = Object.defineProperties(one, { y: { value: { get: () => value } } });
  return Object.create(two, { value: { value: { get: () => value } } });
}
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('accepts a function named get in the object that receives the property', () => {
    const source = `export function make(value: number) {
  const one = Object.defineProperty({ get: () => value }, 'x', { value: 1 });
  const two = Reflect.defineProperty({ get: () => value }, 'x', { value: 1 });
  const three = Object.defineProperties({ get: () => value }, { x: { value: 1 } });
  return [one, two, three, Object.create({ get: () => value }, { x: { value: 1 } })];
}
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('reports a getter for a property that is itself named value', () => {
    const source = `export function make(value: number) {
  const one = Object.defineProperties({}, { value: { get: () => value } });
  const two = Object.create(one, { value: { get: () => value } });
  return Object.defineProperties(two, {
    x: {
      get: () => ({ value: { size: value } }),
    },
  });
}
`;
    assert.deepEqual(reportedLines(source), [2, 3, 6]);
  });

  it('reports a descriptor whose call is itself the value of a property', () => {
    const source = `export function make(value: number) {
  return { value: Object.defineProperty({}, 'x', { get: () => value }) };
}
`;
    assert.deepEqual(reportedLines(source), [2]);
  });

  it('accepts class getters, class generator methods and module-level generator functions', () => {
    const source = `export class Rows {
  get size() {
    return 1;
  }
  async *all() {
    yield this.size;
  }
}
export function* one() {
  yield 1;
}
export const two = async function* () {
  yield 2;
};
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('accepts a line that names its exception', () => {
    const source = GETTER.replace(
      '  get current',
      '  // biome-ignore lint/plugin/no-per-call-hidden-class: made once per client\n  get current',
    );
    assert.deepEqual(reportedLines(source), []);
  });

  it('covers only the source of packages a call passes through', () => {
    const outside = [
      'packages/1-framework/3-tooling/cli/src/file.ts',
      'packages/2-sql-family/5-runtime/test/file.ts',
    ];
    const covered = [
      'packages/1-framework/1-core/framework-components/src/execution/file.ts',
      'packages/2-sql-family/4-lanes/relational-core/src/file.ts',
      'packages/3-extensions/sql-orm-client/src/file.ts',
      'packages/3-extensions/supabase/src/runtime/file.ts',
      'packages/3-targets/postgres/2-adapter/src/file.ts',
      'packages/3-targets/postgres/3-driver/src/file.ts',
      'packages/3-targets/mysql/1-mysql/9-facade/src/file.ts',
    ];
    for (const path of outside) {
      assert.deepEqual(reportedLines(GETTER, path), [], path);
      rmSync(join(directory, path));
    }
    for (const path of covered) {
      assert.deepEqual(reportedLines(GETTER, path), [2], path);
      rmSync(join(directory, path));
    }
  });
});
