import { describe, expect, it } from 'vitest';
import postgresControlTargetDescriptor from '../src/exports/control';
import postgresRuntimeTargetDescriptor from '../src/exports/runtime';

describe('the Postgres control target', () => {
  it('lists the query operations its runtime target provides, so contract emit settles what start-up settles', () => {
    const names = (operations: Readonly<Record<string, unknown>> | undefined) =>
      Object.keys(operations ?? {}).sort();

    expect(names(postgresControlTargetDescriptor.queryOperations?.())).toEqual(
      names(postgresRuntimeTargetDescriptor.queryOperations()),
    );
    expect(names(postgresRuntimeTargetDescriptor.queryOperations())).not.toEqual([]);
  });
});
