import { readFileSync } from 'node:fs';
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import { COMPARISON_METHODS_META } from '../src/types';
import { getTestContext } from './helpers';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

function refusedFromTheTarget(name: string): boolean {
  try {
    createSqlOperationRegistry().register(
      name,
      { impl: () => ({ returnType: { codecId: 'pg/bool@1', nullable: false } }) },
      'postgres',
    );
    return false;
  } catch {
    return true;
  }
}

describe('the names a query operation may not take', () => {
  it('include every member of an ORM field', () => {
    const context = getTestContext();
    const post = createModelAccessor(
      context,
      'public',
      'Post',
      createCollectionTables(context.contract, 'public', 'Post'),
    ) as unknown as Record<string, object>;
    const members = [
      ...new Set([
        ...Object.keys(COMPARISON_METHODS_META),
        ...['title', 'views'].flatMap((field) => Object.keys(post[field] ?? {})),
      ]),
    ];

    expect(
      members.filter(
        (name) => !context.queryOperations.byName.has(name) && !refusedFromTheTarget(name),
      ),
      rootVersion.startsWith('8.0.0-')
        ? 'Until 8.0.0 is released, add each new member of an ORM field to builtinNames in packages/2-sql-family/1-core/operations/src/index.ts.'
        : 'A field method added after 8.0.0 must not go on builtinNames in packages/2-sql-family/1-core/operations/src/index.ts: that would refuse every extension that already has an operation with its name, which then wins over the field method (ADR 342). Leave it off the list and change this test so the new member is not required on it.',
    ).toEqual([]);
  });
});
