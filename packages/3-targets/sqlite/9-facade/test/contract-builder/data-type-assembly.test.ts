import { dataType } from '@internal/framework-components/codec';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import { describe, expect, it } from 'vitest';
import { defineContract, sqlite3_38, sqliteDriver } from '../../src/exports/contract-builder';

const duplicateText: ExtensionPackRef<'sql', 'sqlite'> = {
  kind: 'extension',
  id: 'duplicate-text',
  familyId: 'sql',
  targetId: 'sqlite',
  version: '0.0.1',
  dataTypes: [dataType('sqlite/text', { read: (json) => json })],
};

describe('sqlite defineContract data types', () => {
  it('refuses an extension that registers a data type the target already registers', () => {
    expect(() =>
      defineContract({
        requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
        extensions: { duplicateText },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.DATA_TYPE_DUPLICATE',
        details: expect.objectContaining({
          dataType: 'sqlite/text',
          contributedBy: 'duplicate-text',
        }),
      }),
    );
  });
});
