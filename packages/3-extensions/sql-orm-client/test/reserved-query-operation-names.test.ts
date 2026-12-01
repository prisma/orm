import { readFileSync } from 'node:fs';
import { reservedQueryOperationNames } from '@internal/sql-operations';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import { COMPARISON_METHODS_META } from '../src/types';
import { getTestContext } from './helpers';

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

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
        (name) =>
          !context.queryOperations.byName.has(name) && !reservedQueryOperationNames.has(name),
      ),
      rootVersion.startsWith('8.0.0-')
        ? 'Until 8.0.0 is released, add each new member of an ORM field to reservedQueryOperationNames.'
        : 'A field method added after 8.0.0 must not go on reservedQueryOperationNames: that would refuse every extension that already has an operation with its name, which then wins over the field method (ADR 342). Leave it off the list and change this test so the new member is not required on it.',
    ).toEqual([]);
  });
});
