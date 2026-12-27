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
function reportedLines(source, path = RUNTIME_FILE, plugin = 'no-per-call-hidden-class') {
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
      ({ category, message }) => category === 'plugin' && message.startsWith(`${plugin}: `),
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
`;
    assert.deepEqual(reportedLines(source), [3, 4, 7, 12, 15]);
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
  let settle = () => {};
  settle = () => {};
  return { run: () => value, settle };
}
`;
    assert.deepEqual(reportedLines(source), []);
  });

  it('exempts the helpers for contract authoring from the rule on assigned functions', () => {
    const source =
      'export function build(target: { run?: unknown }) {\n  target.run = () => target;\n}\n';
    const shared = 'packages/1-framework/1-core/framework-components/src/shared';
    assert.deepEqual(reportedLines(source, `${shared}/file.ts`), [2]);
    rmSync(join(directory, `${shared}/file.ts`));
    assert.deepEqual(reportedLines(source, `${shared}/generator-helpers.ts`), []);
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
      'packages/2-mongo-family/5-query-builders/orm/src/file.ts',
      'packages/2-mongo-family/7-runtime/src/file.ts',
      'packages/3-targets/mongo/3-driver/src/file.ts',
      'packages/3-targets/mongo/9-facade/src/file.ts',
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

describe('no-instanceof-promise', () => {
  it('reports the check in the source of a package, and not in its tests', () => {
    const source =
      'export const waits = (x: unknown) => x instanceof Promise;\nexport const dated = (x: unknown) => x instanceof Date;\n';
    const lines = (path) => reportedLines(source, path, 'no-instanceof-promise');
    assert.deepEqual(lines(RUNTIME_FILE), [1]);
    rmSync(join(directory, RUNTIME_FILE));
    assert.deepEqual(lines('packages/2-sql-family/5-runtime/test/file.ts'), []);
  });
});
