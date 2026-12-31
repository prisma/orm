import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { RawDeleteManyCommand } from '@internal/mongo-query-ast/execution';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
} from '../src/core/migrations/migration-factories';
import {
  executeFromMigrationDirectory,
  failureFields,
  makeHarness,
  PLAN_META,
} from './mongo-runner-harness';

/** An operation, and the error that MongoDB 7.0.50 gives for it while the feature compatibility version is 6.0. */
interface Refusal {
  readonly use: string;
  readonly operation: AnyMongoMigrationOperation;
  readonly code: number;
  readonly codeName?: string;
  readonly errmsg: string;
}

const WHY =
  "MongoDB refused this operation because the server's feature compatibility version is below 7.0. A server that was upgraded from MongoDB 6.0 keeps this setting at 6.0 until an administrator completes the upgrade by raising it.";

const copy = dataTransform('copy events', {
  run: () => rawAggregate('events', [{ $match: {} }, { $out: 'measurements' }]),
});
const removal = dataTransform('delete old measurements', {
  run: () => ({
    collection: 'measurements',
    command: new RawDeleteManyCommand('measurements', { value: 5 }),
    meta: PLAN_META,
  }),
});
const update = dataTransform('fill status', {
  run: () => rawUpdateMany('users', { status: null }, { $set: { status: 'new' } }),
});

const refusals: readonly Refusal[] = [
  {
    use: 'a compound wildcard index',
    operation: createIndex('events', [
      { field: 'tenantId', direction: 1 },
      { field: 'metadata.$**', direction: 1 },
    ]),
    code: 67,
    codeName: 'CannotCreateIndex',
    errmsg:
      'Error in specification { key: { tenantId: 1, metadata.$**: 1 }, name: "x" } :: caused by :: wildcard indexes do not allow compounding',
  },
  {
    use: 'a descending wildcard index',
    operation: createIndex('events', [{ field: '$**', direction: -1 }]),
    code: 67,
    codeName: 'CannotCreateIndex',
    errmsg:
      'Error in specification { key: { $**: -1 }, name: "x" } :: caused by :: A numeric value in a $** index key pattern must be positive.',
  },
  {
    use: 'a partial expiring index on a time-series collection',
    operation: createIndex('measurements', [{ field: 'at', direction: 1 }], {
      expireAfterSeconds: 60,
      partialFilterExpression: { 'sensor.kind': 'test' },
    }),
    code: 72,
    codeName: 'InvalidOptions',
    errmsg: 'TTL indexes are not supported on time-series collections',
  },
  {
    use: 'a copy into a time-series collection with $out',
    operation: copy,
    code: 7406100,
    codeName: 'Location7406100',
    errmsg:
      'PlanExecutor error during aggregation :: caused by :: $out to time-series collections is only supported on FCV greater than or equal to 7.1',
  },
  {
    use: 'a delete of measurements by a field other than the metaField',
    operation: removal,
    code: 72,
    errmsg:
      "Cannot perform an update or delete on a time-series collection when querying on a field that is not the metaField 'sensor'",
  },
  {
    use: 'a delete of measurements in a collection without a metaField',
    operation: removal,
    code: 72,
    errmsg:
      'Cannot perform a delete with a non-empty query on a time-series collection that does not have a metaField',
  },
];

/** Runs `operations` and makes MongoDB refuse the last one. No earlier one may use the same kind of command, because the harness fails all commands of that kind. */
async function runRefused(operations: readonly AnyMongoMigrationOperation[], error: Error) {
  const last = operations.at(-1);
  const harness = makeHarness(last === copy || last === removal ? {} : { ddlError: error });
  if (last === copy) harness.driver.failAggregateWith(error);
  if (last === removal) harness.driver.failUpdateManyWith(error);
  const result = await executeFromMigrationDirectory(harness, operations, {
    dirName: '20261201T0000_change',
  });
  return result.assertNotOk();
}

describe('MongoMigrationRunner, a use that MongoDB refuses below feature compatibility version 7.0', () => {
  it.each(refusals)('names the setting for $use', async ({ operation, errmsg, code, codeName }) => {
    const error = new MongoServerError({ code, codeName, errmsg });

    const failure = await runRefused([operation], error);

    const text = (errmsg.split(' :: caused by :: ').at(-1) ?? errmsg).replace(/\.$/, '');
    expect(failureFields(failure)).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Operation ${operation.id} failed: MongoDB error ${code}${codeName === undefined ? '' : ` (${codeName})`}: ${text}`,
      why: `${WHY}${operation === copy ? " MongoDB's text names 7.1, but 7.0 is enough." : ''} The failed apply changed nothing.`,
      meta: {
        operationId: operation.id,
        mongoCode: code,
        ...(codeName === undefined ? {} : { codeName }),
        databaseUnchanged: true,
      },
    });
    expect(failure.cause).toBe(error);
  });

  describe('after other operations ran', () => {
    const emailIndex = createIndex('users', [{ field: 'email', direction: 1 }]);
    const secondUpdate = dataTransform('fill role', {
      run: () => rawUpdateMany('users', { role: null }, { $set: { role: 'reader' } }),
    });
    const BEGINNING = `${WHY} MongoDB's text names 7.1, but 7.0 is enough.`;
    const END = 'The operations that ran before the failure stay applied.';

    async function whyAfter(
      before: readonly AnyMongoMigrationOperation[],
      executionChecks?: Parameters<typeof executeFromMigrationDirectory>[3],
    ) {
      const harness = makeHarness();
      harness.inspectionExecutor.indexes = [{ v: 2, key: { email: 1 }, name: 'email_1' }];
      harness.driver.failAggregateWith(
        new MongoServerError({
          code: 7406100,
          errmsg:
            '$out to time-series collections is only supported on FCV greater than or equal to 7.1',
        }),
      );
      const result = await executeFromMigrationDirectory(
        harness,
        [...before, copy],
        { dirName: '20261201T0000_change' },
        executionChecks,
      );
      return result.assertNotOk().why;
    }

    it('names the one that has no check, which a new run repeats', async () => {
      expect(await whyAfter([emailIndex, update])).toBe(
        `${BEGINNING} A new run repeats operation "${update.id}", because it has no check that shows that it already ran. ${END}`,
      );
    });

    it('names several that have no check', async () => {
      expect(await whyAfter([update, secondUpdate])).toBe(
        `${BEGINNING} A new run repeats operations "${update.id}" and "${secondUpdate.id}", because they have no check that shows that they already ran. ${END}`,
      );
    });

    it('promises nothing about one that has a check', async () => {
      const why = await whyAfter([emailIndex]);

      expect(why?.startsWith(BEGINNING)).toBe(true);
      expect(why).not.toContain('new run');
    });

    it('names all of them when postchecks are turned off', async () => {
      const why = await whyAfter([emailIndex, update], { prechecks: false, postchecks: false });

      expect(why).toBe(
        `${BEGINNING} A new run repeats operations "${emailIndex.id}" and "${update.id}", because postchecks or idempotency checks are turned off. ${END}`,
      );
    });
  });

  it.each(refusals)(
    'does not name it for $use when the error of that code has another text',
    async ({ operation, code }) => {
      const error = new MongoServerError({ code, errmsg: 'something else is wrong' });

      const why = await runRefused([operation], error).then(
        (failure) => failure.why,
        (thrown: unknown) => (thrown === error ? undefined : String(thrown)),
      );

      expect(why ?? '').not.toContain('feature compatibility version');
    },
  );

  it('does not name it for an update of measurements, which MongoDB refuses with the text of the delete on every version', async () => {
    const harness = makeHarness();
    harness.driver.failUpdateManyWith(
      new MongoServerError({
        code: 72,
        errmsg:
          "Cannot perform an update or delete on a time-series collection when querying on a field that is not the metaField 'sensor'",
      }),
    );

    const result = await executeFromMigrationDirectory(harness, [update], {
      dirName: '20261201T0000_change',
    });

    expect(result.assertNotOk().why).not.toContain('feature compatibility version');
  });
});
