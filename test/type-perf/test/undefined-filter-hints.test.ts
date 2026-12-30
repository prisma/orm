import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';
import { runTsc } from '../src/measure';
import type { CompilerName } from '../src/rules';
import { emitSchema, generatedDir } from '../src/workspace';

const hint = {
  where:
    'this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null',
  first:
    'this value may be undefined; check it before the query; to match rows that have no value, pass null',
  relation:
    'this value may be undefined; if it is required, check it before the query; if the condition is optional, put the whole relation condition inside with(), which then matches more rows; to match rows that have no value, pass null',
  nestedWhere:
    'this value may be undefined; if it is required, check it before the query; if the filter is optional, call where() only when there is a value, which then writes every related row; to match rows that have no value, pass null',
  cursor:
    'this value may be undefined; if it is required, check it before the query; for the first page, which has no cursor, use with()',
  whereFilter:
    'the filter may be undefined; if it is required, check it before the query; if it is optional, use with(), which then matches more rows',
  firstFilter:
    'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
  callback:
    'the function must return a condition; if the filter is optional, move the test into with()',
  operand:
    'if this value may be undefined, check it before the query, or put the whole where inside with()',
};

const calls = {
  'orm.Task0.where({ projectId, title, priority }).all()': hint.where,
  'orm.Task0.where({ projectId, id }).deleteAll()': hint.where,
  'orm.Task0.where(filter).all()': hint.whereFilter,
  'orm.Task0.first({ id })': hint.first,
  'orm.Task0.firstOrThrow({ id })': hint.first,
  'orm.Task0.where({ projectId }).first({ id, title })': hint.first,
  'orm.Task0.first({ id }, () => {})': hint.first,
  'orm.Task0.prepared.first({ id })': hint.first,
  'orm.Task0.first(filter)': hint.firstFilter,
  'orm.Organization0.where((org) => org.users.some({ name }))': hint.relation,
  'orm.Organization0.where((org) => org.users.some({ name, email: title }))': hint.relation,
  'orm.Task0.orderBy((task) => task.id.asc()).cursor({ id })': hint.cursor,
  'orm.Project0.where({ id: projectId }).updateFirst({ tasks: (tasks) => tasks.where({ title }).deleteAll() })':
    hint.nestedWhere,
  "orm.Task0.select('id').deleteAll()": 'CallWhereFirstOrPassAllToWhereForEveryRow',
  "orm.Task0.where([{ title: 'a' }, { title: 'b' }])":
    'pass one object; for several conditions use or(…) in a callback',
  'orm.Task0.where(1)': 'pass an object or a function',
  'orm.Task0.where(flag)': 'pass an object or a function',
  'orm.Task0.where(10n)': 'pass an object or a function',
  'orm.Task0.first(flag)': 'pass an object or a function',
  'orm.Task0.firstOrThrow(priority ?? 1, () => {})': 'pass an object or a function',
  'orm.Task0.prepared.first(true)': 'pass an object or a function',
  'orm.Task0.where((task) => title && task.title.eq(title))': hint.callback,
  'orm.Task0.first((task) => title && task.title.eq(title))': hint.callback,
  'orm.Task0.where((task) => search && task.title.ilike(search))': hint.callback,
  'orm.Task0.where((task) => task.createdAt.gte(since))': hint.operand,
  'orm.Task0.where((task) => task.title.eq(title))': hint.operand,
  "orm.Task0.where((task) => task.createdAt.gte('2024-01-01'))": hint.operand,
  'orm.Task0.where((task) => task.title.like(title))': hint.operand,
  'orm.Task0.where((task) => task.title.in([title]))': hint.operand,
} as const;

/** Calls that must compile on both compilers. */
const controls = [
  'orm.Task0.where({ projectId }).all()',
  'orm.Task0.where({ projectId, title: title ?? null }).all()',
  'orm.Task0.where((task) => task.projectId.eq(projectId)).all()',
  'orm.Task0.where({ projectId }).with((q) => title !== undefined && q.where({ title })).deleteAll()',
  'orm.Task0.first()',
  'orm.Task0.first({ projectId })',
  'orm.Task0.first(undefined, () => {})',
  'orm.Task0.firstOrThrow((task) => task.projectId.eq(projectId), () => {})',
  'orm.Task0.prepared.first({ projectId })',
  'orm.Task0.where(all()).deleteAll()',
  'orm.Task0.where({ projectId }).where(all()).deleteAll()',
  'orm.Organization0.where((org) => org.users.some({ name: name ?? null }))',
  'orm.Task0.orderBy((task) => task.id.asc()).cursor({ id: projectId })',
  'orm.Task0.with((q) => since && q.where((task) => task.createdAt.gte(since)))',
  'orm.Task0.with((q) => search && q.where((task) => task.title.ilike(search)))',
];

const program = `import { db } from '#db';
import { all } from '@prisma/orm-postgres/orm-client';

const orm = db.orm.public;
declare const projectId: string;
declare const id: string | undefined;
declare const title: string | undefined;
declare const priority: number | undefined;
declare const name: string | undefined;
declare const filter: { id: string } | undefined;
declare const flag: boolean;
declare const since: Date | undefined;
declare const search: string | undefined;
${[...Object.keys(calls), ...controls].map((call) => `${call};`).join('\n')}
`;

const optionSets = {
  strict: { strict: true },
  'exact optional properties': {
    strict: true,
    exactOptionalPropertyTypes: true,
    noUncheckedIndexedAccess: true,
  },
};

const hintsDir = join(generatedDir, 'undefined-filter-hints');

function writeProject(name: string, options: object): string {
  const dir = join(hintsDir, name.replaceAll(' ', '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'hints.ts'), program);
  const project = join(dir, 'tsconfig.json');
  const tsconfig = {
    compilerOptions: {
      ...options,
      module: 'preserve',
      target: 'esnext',
      lib: ['esnext'],
      noEmit: true,
      skipLibCheck: true,
      resolveJsonModule: true,
      types: [],
      paths: { '#db': [relative(dir, join(hintsDir, 'schema', 'db.ts'))] },
    },
    files: ['hints.ts'],
  };
  writeFileSync(project, `${JSON.stringify(tsconfig, null, 2)}\n`);
  return project;
}

/** The errors the compiler prints for each line of the program, with their continuation lines. */
async function errorsByCall(
  compiler: CompilerName,
  project: string,
): Promise<Map<string, string[][]>> {
  const output = await runTsc(compiler, ['-p', project, '--pretty', 'false'], {
    allowErrors: true,
  });
  const lines = program.split('\n');
  const errors = new Map<string, string[][]>();
  let current: string[] = [];
  for (const line of output.split('\n')) {
    const start = /hints\.ts\((\d+),\d+\): error (.*)$/.exec(line);
    if (start) {
      const call = lines[Number(start[1]) - 1]?.replace(/;$/, '') ?? '';
      current = [start[2] ?? ''];
      errors.set(call, [...(errors.get(call) ?? []), current]);
    } else if (line.startsWith(' ')) {
      current.push(line.trim());
    }
  }
  return errors;
}

describe('the compile errors for a filter value that may be undefined', () => {
  emitSchema(10, join(hintsDir, 'schema'));

  for (const [optionsName, options] of Object.entries(optionSets)) {
    const project = writeProject(optionsName, options);
    for (const compiler of ['5.9', '7.0'] as const) {
      it(`show the hint, and only for the wrong calls, on TypeScript ${compiler}, ${optionsName}`, async () => {
        const errors = await errorsByCall(compiler, project);
        expect([...errors.keys()]).toEqual(Object.keys(calls));
        for (const [call, expected] of Object.entries(calls)) {
          for (const error of errors.get(call) ?? []) {
            expect(error.join('\n'), call).toContain(expected);
          }
        }
      }, 120_000);
    }
  }
});
