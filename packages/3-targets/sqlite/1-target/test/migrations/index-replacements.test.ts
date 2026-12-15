import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { SqlIndexIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import {
  type IndexFinding,
  renamedColumnIndex,
} from '../../src/core/migrations/index-replacements';

function finding(name: string, columns: readonly IndexColumn[]): IndexFinding {
  return {
    issue: { path: ['database', 'Profile', `index:${name}`] } as IndexFinding['issue'],
    tableName: 'Profile',
    index: new SqlIndexIR({
      naming: { kind: 'exact', name },
      columns,
      where: undefined,
      unique: false,
      type: undefined,
      options: undefined,
      annotations: undefined,
      dependsOn: undefined,
      partial: false,
    }),
  };
}

describe('renamedColumnIndex', () => {
  const matches = renamedColumnIndex('Profile', 'emailAddress');

  it('pairs an index on the column with its replacement', () => {
    expect(
      matches(finding('old_idx', ['emailAddress']), finding('new_idx', ['emailAddress'])),
    ).toBe(true);
  });

  it('pairs indexes that order the column by the names of their columns', () => {
    const ordered = [{ name: 'emailAddress', direction: 'desc' as const }];
    expect(matches(finding('old_idx', ordered), finding('new_idx', ordered))).toBe(true);
  });

  it('does not pair indexes on other columns', () => {
    expect(matches(finding('old_idx', ['other']), finding('new_idx', ['other']))).toBe(false);
  });
});
