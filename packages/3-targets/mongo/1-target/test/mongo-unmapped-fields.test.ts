import { describe, expect, it } from 'vitest';
import { assertKeepsUnmappedValues } from '../src/core/migrations/mongo-unmapped-fields';
import { RenameFieldCall, UnsetFieldCall } from '../src/core/migrations/op-factory-call';
import { contract } from './mongo-statement-fixtures';

describe('assertKeepsUnmappedValues', () => {
  const to = contract(
    'to',
    { Admin: { collection: 'users', fields: ['name'] } },
    { users: { holds: ['name', 'legacy'] }, other: {} },
  );

  it.each([
    ['removes an unmapped field', new UnsetFieldCall('users', 'legacy')],
    ['renames one away', new RenameFieldCall('users', 'legacy', 'name')],
  ])('throws for a step that %s', (_, call) => {
    expect(() => assertKeepsUnmappedValues(to, [call])).toThrow(
      `"${call.label}" would take away values that the new contract lists as unmapped`,
    );
  });

  it('accepts the removal of a name that the contract does not list, or lists for another collection', () => {
    const calls = [new UnsetFieldCall('users', 'old'), new UnsetFieldCall('other', 'legacy')];
    expect(() => assertKeepsUnmappedValues(to, calls)).not.toThrow();
  });
});
