import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import postgres from '@internal/postgres/runtime';
import { describe, expectTypeOf, test } from 'vitest';
import pgvectorPack from '../src/exports/pack';
import pgvector from '../src/exports/runtime';

const contract = defineContract(
  {
    requiredCapabilities: [...postgres18, ...postgresDriver],
    extensions: { pgvector: pgvectorPack },
  },
  ({ field, model, type }) => ({
    models: {
      Post: model('Post', {
        fields: {
          id: field.column(type.Int()).id(),
          title: field.column(type.String()),
          subtitle: field.column(type.String()).optional(),
          published: field.column(type.Boolean()),
          reviewed: field.column(type.Boolean()).optional(),
          embedding: field.column(type.pgvector.Vector(3)),
          summary: field.column(type.pgvector.Vector(3)).optional(),
        },
      }).sql({ table: 'post' }),
    },
  }),
);

const posts = postgres({ contract, extensions: [pgvector] }).orm.public.Post;

describe('an operation called as a method of a field', () => {
  test('has a result that is nullable when the field or an argument can be null, and only then', () => {
    posts.where((p) => {
      expectTypeOf(p.title.ilike('%a%').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(p.title.ilike(p.title).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(p.title.ilike(p.subtitle).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(p.subtitle.ilike('%a%').returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(p.subtitle.ilike(p.subtitle).returnType.nullable).toEqualTypeOf<true>();

      const vector = [1, 2, 3];
      expectTypeOf(p.embedding.cosineDistance(vector).returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(
        p.embedding.cosineDistance(p.embedding).returnType.nullable,
      ).toEqualTypeOf<false>();
      expectTypeOf(p.embedding.cosineDistance(p.summary).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(p.embedding.cosineDistance(null).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(p.summary.cosineDistance(vector).returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(p.summary.cosineDistance(p.summary).returnType.nullable).toEqualTypeOf<true>();
      return p.title.ilike('%a%');
    });
  });

  test('is an update value of a required field only when it cannot be null', () => {
    const one = posts.where({ id: 1 });
    one.updateAll((p) => ({ published: p.title.ilike('%a%') }));
    one.updateAll((p, { fns }) => ({ published: fns.ilike(p.title, '%a%') }));
    one.updateAll((p) => ({ reviewed: p.title.ilike(p.subtitle) }));
    // @ts-expect-error the pattern can be null, so the result can be, and `published` is required
    one.updateAll((p) => ({ published: p.title.ilike(p.subtitle) }));
    // @ts-expect-error the field can be null, so the result can be, and `published` is required
    one.updateAll((p) => ({ published: p.subtitle.ilike('%a%') }));
  });
});
