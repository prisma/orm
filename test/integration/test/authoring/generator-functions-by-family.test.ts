import mongoAdapter from '@internal/adapter-mongo/control';
import mongoRuntimeAdapter from '@internal/adapter-mongo/runtime';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresRuntimeAdapter from '@internal/adapter-postgres/runtime';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import sql from '@internal/family-sql/control';
import type { GeneratorFunctionCall } from '@internal/framework-components/components';
import { createControlStack } from '@internal/framework-components/control';
import { builtinGeneratorIds } from '@internal/ids';
import { gen as mongoGen } from '@internal/mongo/contract-builder';
import { gen as postgresGen } from '@internal/postgres/contract-builder';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import postgres from '@internal/target-postgres/control';
import { describe, expect, expectTypeOf, it } from 'vitest';

const mongoFunctions = createControlStack({
  family: mongoFamilyDescriptor,
  target: mongoTargetDescriptor,
  adapter: mongoAdapter,
}).generatorFunctions;
const postgresFunctions = createControlStack({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
}).generatorFunctions;

const mongoText = { codecId: 'mongo/string@1', typeParams: undefined, length: undefined };
const postgresText = { codecId: 'pg/text@1', typeParams: undefined, length: undefined };

const mongoUuid = { codecId: 'mongo/uuid@1', typeParams: undefined, length: undefined };
const postgresUuid = { codecId: 'pg/uuid@1', typeParams: undefined, length: undefined };

const calls: readonly GeneratorFunctionCall[] = [
  { name: 'uuid', args: {} },
  ...[4, 7, 1, 4.5, '7', null].map((version) => ({ name: 'uuid', args: { version } })),
  { name: 'cuid', args: {} },
  ...[2, 1, '2'].map((version) => ({ name: 'cuid', args: { version } })),
  { name: 'ulid', args: {} },
  { name: 'ksuid', args: {} },
  { name: 'nanoid', args: {} },
  ...[2, 21, 255, 1, 256, 2.5, '8', null].map((size) => ({ name: 'nanoid', args: { size } })),
];

describe('the identifier generator functions of MongoDB and PostgreSQL', () => {
  it('are the same functions on text', () => {
    expect(mongoFunctions.functionsFor(mongoText.codecId).map(({ name }) => name)).toEqual(
      postgresFunctions.functionsFor(postgresText.codecId).map(({ name }) => name),
    );
  });

  it.each(calls)('resolve $name($args) alike', (call) => {
    expect(mongoFunctions.resolve(call, mongoText)).toEqual(
      postgresFunctions.resolve(call, postgresText),
    );
  });

  it('are the same functions on Uuid, and resolve alike', () => {
    const onMongo = mongoFunctions.functionsFor(mongoUuid.codecId).map(({ name }) => name);
    expect(onMongo).toEqual(
      postgresFunctions.functionsFor(postgresUuid.codecId).map(({ name }) => name),
    );
    for (const call of calls.filter(({ name }) => onMongo.includes(name))) {
      expect(mongoFunctions.resolve(call, mongoUuid)).toEqual(
        postgresFunctions.resolve(call, postgresUuid),
      );
    }
  });

  it('print each generator alike', () => {
    for (const generator of [
      ...builtinGeneratorIds.map((id) => ({ kind: 'generator', id }) as const),
      { kind: 'generator', id: 'nanoid', params: { size: 8 } } as const,
    ]) {
      const printed = mongoFunctions.callFor(generator, mongoText);
      expect(printed).toBeDefined();
      expect(printed).toEqual(postgresFunctions.callFor(generator, postgresText));
    }
  });

  it('have the same gen helpers in TypeScript', () => {
    expectTypeOf<typeof mongoGen>().toEqualTypeOf<typeof postgresGen>();
    expect({
      names: Object.keys(mongoGen).sort(),
      calls: [mongoGen.uuid(), mongoGen.uuid(7), mongoGen.cuid(2), mongoGen.nanoid(8)],
    }).toEqual({
      names: Object.keys(postgresGen).sort(),
      calls: [postgresGen.uuid(), postgresGen.uuid(7), postgresGen.cuid(2), postgresGen.nanoid(8)],
    });
  });

  it('run the same generators, each once per field', () => {
    const registered = (adapter: typeof mongoRuntimeAdapter | typeof postgresRuntimeAdapter) =>
      (adapter.mutationDefaultGenerators?.() ?? [])
        .filter(({ id }) => builtinGeneratorIds.some((builtin) => builtin === id))
        .map(({ id, stability, generate }) => ({
          id,
          stability,
          length: String(generate()).length,
        }));
    expect(registered(mongoRuntimeAdapter)).toEqual(registered(postgresRuntimeAdapter));
  });
});
