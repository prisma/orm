import { describe, expect, it } from 'vitest';
import {
  type BuildAggregateInputs,
  refuseDeclaredExtensionTargetMismatch,
} from '../../src/control-api/operations/contract-space-aggregate-loader';

function inputsWithExtensionFor(extensionTargetId: string): BuildAggregateInputs<'sql', 'mysql'> {
  return {
    targetId: 'mysql',
    extensions: [{ id: 'vectors', targetId: extensionTargetId, contractSpace: {} }],
  } as unknown as BuildAggregateInputs<'sql', 'mysql'>;
}

describe('an extension whose contract space is for another target', () => {
  it('is refused before any file is read', () => {
    expect(refuseDeclaredExtensionTargetMismatch(inputsWithExtensionFor('mariadb'))).toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      meta: {
        violations: [
          { kind: 'targetMismatch', spaceId: 'vectors', expected: 'mysql', actual: 'mariadb' },
        ],
      },
    });
  });

  it('is accepted when it is for the project target', () => {
    expect(refuseDeclaredExtensionTargetMismatch(inputsWithExtensionFor('mysql'))).toBeNull();
  });
});
