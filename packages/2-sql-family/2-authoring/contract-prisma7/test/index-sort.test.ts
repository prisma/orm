import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { describe, expect, it } from 'vitest';
import { indexNode } from '../src/indexes';
import { interpretSchemaTextResult } from './support';

const attribute = (directions: readonly ('asc' | 'desc' | undefined)[]) => ({
  fields: undefined,
  directions,
  operatorClasses: [],
  map: undefined,
  type: undefined,
  span: { start: { offset: 0, line: 1, column: 1 }, end: { offset: 0, line: 1, column: 1 } },
});

describe('indexNode', () => {
  it('keeps a column without sort as its name and a sorted one as name and direction', () => {
    const node = indexNode(
      'Post',
      ['title', 'body', 'slug'],
      attribute([undefined, 'desc', 'asc']),
      false,
      63,
    );
    expect(node.columns).toEqual([
      'title',
      { name: 'body', direction: 'desc' },
      { name: 'slug', direction: 'asc' },
    ]);
  });

  it('names the index from column names alone', () => {
    const node = indexNode('Post', ['title', 'body'], attribute(['desc', 'desc']), true, 63);
    expect(node.map).toBe('Post_title_body_key');
  });
});

const schema = (index: string) => `datasource db {
  provider = "postgresql"
}

model Post {
  id    Int    @id
  title String

  ${index}
}
`;

describe('sort on an index type', () => {
  it('is accepted on an index without a type and on type BTree', () => {
    for (const index of [
      '@@index([title(sort: Desc)])',
      '@@index([title(sort: Desc)], type: BTree)',
    ]) {
      const result = interpretSchemaTextResult(schema(index));
      expect(result.ok).toBe(true);
    }
  });

  it('is refused on a type the binding does not list as ordered', () => {
    const result = interpretSchemaTextResult(schema('@@index([title(sort: Desc)], type: BTree)'), {
      ...prisma7PostgresBinding,
      orderedIndexTypes: [],
    });
    expect(
      result.ok ? [] : result.failure.diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(['PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED']);
  });

  it('is accepted without a type even when the binding lists no ordered type', () => {
    const result = interpretSchemaTextResult(schema('@@index([title(sort: Desc)])'), {
      ...prisma7PostgresBinding,
      orderedIndexTypes: [],
    });
    expect(result.ok).toBe(true);
  });

  describe('with a binding that does not state orderedIndexTypes', () => {
    const { orderedIndexTypes: _stated, ...binding } = prisma7PostgresBinding;

    it('refuses a typed index', () => {
      const result = interpretSchemaTextResult(
        schema('@@index([title(sort: Desc)], type: BTree)'),
        binding,
      );
      expect(
        result.ok ? [] : result.failure.diagnostics.map((diagnostic) => diagnostic.code),
      ).toEqual(['PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED']);
    });

    it('accepts an index without a type', () => {
      expect(interpretSchemaTextResult(schema('@@index([title(sort: Desc)])'), binding).ok).toBe(
        true,
      );
    });
  });
});
