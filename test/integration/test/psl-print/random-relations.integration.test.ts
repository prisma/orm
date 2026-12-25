/** Contracts with several relations between the same models, made from a fixed seed: `contract print` writes a schema that reads back as the same contract, or refuses the contract. */

import type { Contract } from '@internal/contract/types';
import {
  buildSqlContractFromDefinition,
  type ContractDefinition,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { postgresTypeLookups } from '../postgres-type-lookups';
import {
  composePostgresStack,
  printContract,
  readPsl,
  serializedWithoutCapabilities,
} from './print-and-read-back';

type Relations = NonNullable<ContractDefinition['models'][number]['relations']>[number][];
type ForeignKeys = NonNullable<ContractDefinition['models'][number]['foreignKeys']>[number][];

function randomNumbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return (state >> 8) % below;
  };
}

const int4 = { codecId: 'pg/int4@1' } as const;
const columnsOf = { A: ['id', 'n', 'p'], B: ['id', 'n', 'p'], J: ['a', 'b', 'b2', 'x'] } as const;
type Name = keyof typeof columnsOf;

function randomContract(
  random: (below: number) => number,
  withViews: boolean,
): Contract<SqlStorage> | undefined {
  const pick = <T>(values: readonly [T, ...T[]]): T => values[random(values.length)] ?? values[0];
  const views = new Set<Name>(withViews ? (['A', 'B'] as const).filter(() => random(2) === 0) : []);
  const relations: Record<Name, Relations> = { A: [], B: [], J: [] };
  const foreignKeys: Record<Name, ForeignKeys> = { A: [], B: [], J: [] };
  const toOne = (
    owner: Name,
    fieldName: string,
    target: Name,
    from: readonly string[],
    to: readonly string[],
  ) => {
    relations[owner].push({
      fieldName,
      toModel: target,
      toTable: target,
      cardinality: 'N:1',
      nullable: false,
      on: { parentTable: owner, parentColumns: from, childTable: target, childColumns: to },
    });
    if (!views.has(owner) && !views.has(target)) {
      foreignKeys[owner].push({
        columns: from,
        references: { model: target, table: target, columns: to },
      });
    }
  };
  const toMany = (
    owner: Name,
    fieldName: string,
    target: Name,
    by: readonly string[],
    local: readonly string[],
  ) =>
    relations[owner].push({
      fieldName,
      toModel: target,
      toTable: target,
      cardinality: '1:N',
      on: { parentTable: owner, parentColumns: local, childTable: target, childColumns: by },
    });
  const manyToMany = (
    owner: Name,
    fieldName: string,
    target: Name,
    from: string,
    to: string,
    local: string,
    referenced: string,
  ) =>
    relations[owner].push({
      fieldName,
      toModel: target,
      toTable: target,
      cardinality: 'N:M',
      on: { parentTable: owner, parentColumns: [local], childTable: 'J', childColumns: [from] },
      through: {
        table: 'J',
        parentColumns: [from],
        childColumns: [to],
        targetColumns: [referenced],
      },
    });

  const aKey = pick(['id', 'id', 'n']);
  const bKey = pick(['id', 'id', 'n']);
  if (random(8) > 0) toOne('J', 'toA', 'A', ['a'], [aKey]);
  if (random(8) > 0) toOne('J', 'toB', 'B', ['b'], [bKey]);
  if (random(4) === 0) toOne('J', 'toBAgain', 'B', [pick(['b', 'b2'])], [pick(['id', 'n'])]);
  if (random(4) > 0) manyToMany('A', 'bs', 'B', 'a', 'b', random(6) > 0 ? aKey : 'p', bKey);
  if (random(4) === 0) manyToMany('A', 'bsAgain', 'B', 'a', 'b', aKey, bKey);
  if (random(3) === 0) manyToMany('B', 'as', 'A', 'b', 'a', bKey, aKey);
  if (random(3) === 0) toMany('A', 'js', 'J', ['a'], [aKey]);
  if (random(2) === 0) {
    toOne('B', 'a', 'A', ['p'], [pick(['id', 'n'])]);
    if (random(2) === 0) toMany('A', 'ownBs', 'B', ['p'], [pick(['id', 'id', 'n'])]);
    if (random(4) === 0) toOne('B', 'aAgain', 'A', ['p'], [pick(['id', 'id', 'n'])]);
    if (random(3) === 0) toMany('A', 'ownBsAgain', 'B', ['p'], [pick(['id', 'id', 'n'])]);
  }

  const junctionKey = pick([['a', 'b'], ['a', 'b'], ['a', 'b'], ['x']] as const);
  const fieldsOf = (name: Name) =>
    columnsOf[name].map((column) => ({
      fieldName: column,
      columnName: column,
      descriptor: int4,
      nullable: false,
    }));
  const names = ['A', 'B', 'J'] as const;
  try {
    return buildSqlContractFromDefinition(
      {
        warnings: undefined,
        target: postgresPack,
        requiredCapabilities: [...postgres18, ...postgresDriver],
        createNamespace: postgresCreateNamespace,
        models: names
          .filter((name) => !views.has(name))
          .map((name) => ({
            modelName: name,
            tableName: name,
            fields: fieldsOf(name),
            id: { columns: name === 'J' ? junctionKey : ['id'] },
            uniques: name === 'J' ? [] : [{ columns: ['n'] }],
            relations: relations[name],
            foreignKeys: foreignKeys[name],
          })),
        viewModels: names
          .filter((name) => views.has(name))
          .map((name) => ({
            modelName: name,
            viewName: name,
            fields: fieldsOf(name),
            uniqueKeys: [{ columns: ['id'] }, { columns: ['n'] }],
            relations: relations[name],
          })),
      },
      postgresTypeLookups.codecLookup,
      postgresTypeLookups.dataTypeLookup,
    );
  } catch (error) {
    if (isStructuredError(error)) return undefined;
    throw error;
  }
}

describe.each([
  ['between tables', false, 11],
  ['with views', true, 23],
])('random relations %s', (_, withViews, seed) => {
  it('read back as the same contract, or are refused', async () => {
    const random = randomNumbers(seed);
    const stack = composePostgresStack();
    const outcomes = { same: 0, refused: 0 };
    const wrong: string[] = [];
    for (let round = 0; round < 120; round++) {
      const contract = randomContract(random, withViews);
      if (contract === undefined) continue;
      let text: string;
      try {
        ({ text } = printContract(contract, stack));
      } catch (error) {
        if (!isStructuredError(error) || error.code !== 'CONTRACT.PRINT_UNSUPPORTED') throw error;
        outcomes.refused++;
        continue;
      }
      const readBack = await readPsl(text, { stack }).catch((error: Error) => error);
      const same =
        !(readBack instanceof Error) &&
        JSON.stringify(serializedWithoutCapabilities(readBack)) ===
          JSON.stringify(serializedWithoutCapabilities(contract));
      if (same) outcomes.same++;
      else wrong.push(readBack instanceof Error ? readBack.message : text);
    }
    expect(wrong.slice(0, 1)).toEqual([]);
    expect(outcomes.same).toBeGreaterThan(20);
    expect(outcomes.refused).toBeGreaterThan(10);
  });
});
