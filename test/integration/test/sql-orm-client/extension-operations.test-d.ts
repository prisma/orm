import {
  and,
  type CodecField,
  type Collection,
  type ModelAccessor,
  not,
  or,
} from '@internal/sql-orm-client';
import type { CodecTypes } from '@internal/target-postgres/codec-types';
import {
  phrasetoTsquery,
  plaintoTsquery,
  toTsquery,
  tsquery,
  websearchToTsquery,
} from '@internal/target-postgres/full-text';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/generated/contract';

type PostAccessor = ModelAccessor<Contract, 'Post'>;
type UserAccessor = ModelAccessor<Contract, 'User'>;

declare const requiredTitle: PostAccessor['title'];
type UserTagAccessor = ModelAccessor<Contract, 'UserTag'>;

describe('extension operations only appear on fields whose codec matches', () => {
  test('vector field exposes cosineDistance', () => {
    expectTypeOf<PostAccessor['embedding']>().toHaveProperty('cosineDistance');
  });

  test('vector field exposes cosineSimilarity', () => {
    expectTypeOf<PostAccessor['embedding']>().toHaveProperty('cosineSimilarity');
  });

  test('text field does not expose cosineDistance', () => {
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('cosineDistance');
  });

  test('text field does not expose cosineSimilarity', () => {
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('cosineSimilarity');
  });

  test('numeric field does not expose cosineDistance', () => {
    expectTypeOf<PostAccessor['views']>().not.toHaveProperty('cosineDistance');
  });

  test('numeric field does not expose cosineSimilarity', () => {
    expectTypeOf<PostAccessor['views']>().not.toHaveProperty('cosineSimilarity');
  });

  test('fields on a model without vector columns have no extension ops', () => {
    expectTypeOf<UserAccessor['name']>().not.toHaveProperty('cosineDistance');
    expectTypeOf<UserAccessor['name']>().not.toHaveProperty('cosineSimilarity');
  });
});

describe('extension operation argument types', () => {
  test('cosineDistance accepts raw JS value, null, and another vector column', () => {
    type Fn = PostAccessor['embedding']['cosineDistance'];
    expectTypeOf<Fn>().toBeFunction();
    const fn = null as unknown as Fn;
    // Raw JS vector literal
    fn([1, 2, 3]);
    // null (embedding is nullable)
    fn(null);
    // Another vector column — column handles implement Expression, so they
    // satisfy the Expression arm of CodecExpression.
    const otherPost = null as unknown as PostAccessor;
    fn(otherPost.embedding);
  });

  test('cosineSimilarity accepts raw JS value, null, and another vector column', () => {
    type Fn = PostAccessor['embedding']['cosineSimilarity'];
    expectTypeOf<Fn>().toBeFunction();
    const fn = null as unknown as Fn;
    fn([1, 2, 3]);
    fn(null);
    const otherPost = null as unknown as PostAccessor;
    fn(otherPost.embedding);
  });
});

describe('extension ops return a field of the return codec', () => {
  type CosineDistanceResult = ReturnType<PostAccessor['embedding']['cosineDistance']>;

  test('cosineDistance on the nullable embedding returns a nullable float8 field', () => {
    expectTypeOf<CosineDistanceResult>().toEqualTypeOf<CodecField<Contract, 'pg/float8@1', true>>();
  });

  test('cosineDistance result exposes eq', () => {
    expectTypeOf<CosineDistanceResult>().toHaveProperty('eq');
  });

  test('cosineDistance result exposes gt', () => {
    expectTypeOf<CosineDistanceResult>().toHaveProperty('gt');
  });

  test('cosineDistance result exposes lt', () => {
    expectTypeOf<CosineDistanceResult>().toHaveProperty('lt');
  });

  test('cosineDistance result exposes asc for ordering', () => {
    expectTypeOf<CosineDistanceResult>().toHaveProperty('asc');
  });

  test('cosineDistance result exposes desc for ordering', () => {
    expectTypeOf<CosineDistanceResult>().toHaveProperty('desc');
  });

  test('cosineDistance result does not expose like (textual-only)', () => {
    expectTypeOf<CosineDistanceResult>().not.toHaveProperty('like');
  });

  test('cosineDistance result does not expose ilike (extension op, not comparison method)', () => {
    expectTypeOf<CosineDistanceResult>().not.toHaveProperty('ilike');
  });
});

describe('ilike extension operation on text fields', () => {
  test('text field exposes ilike', () => {
    expectTypeOf<PostAccessor['title']>().toHaveProperty('ilike');
  });

  test('ilike on a non-null field returns a non-null Boolean field', () => {
    expectTypeOf(requiredTitle.ilike('%x%')).toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', false>
    >();
  });

  test('ilike on a nullable field returns a nullable Boolean field', () => {
    expectTypeOf<ReturnType<UserTagAccessor['note']['ilike']>>().toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', true>
    >();
  });

  test('numeric field does not expose ilike', () => {
    expectTypeOf<PostAccessor['views']>().not.toHaveProperty('ilike');
  });

  test('vector field does not expose ilike', () => {
    expectTypeOf<PostAccessor['embedding']>().not.toHaveProperty('ilike');
  });
});

describe('vector field itself: only equality trait', () => {
  test('vector field exposes eq', () => {
    expectTypeOf<PostAccessor['embedding']>().toHaveProperty('eq');
  });

  test('vector field exposes isNull', () => {
    expectTypeOf<PostAccessor['embedding']>().toHaveProperty('isNull');
  });

  test('vector field does not expose gt (no order trait)', () => {
    expectTypeOf<PostAccessor['embedding']>().not.toHaveProperty('gt');
  });

  test('vector field does not expose like (no textual trait)', () => {
    expectTypeOf<PostAccessor['embedding']>().not.toHaveProperty('like');
  });

  test('vector field does not expose asc (no order trait)', () => {
    expectTypeOf<PostAccessor['embedding']>().not.toHaveProperty('asc');
  });
});

describe('full-text search operations on text fields', () => {
  test('text field exposes the full-text operations', () => {
    expectTypeOf<PostAccessor['title']>().toHaveProperty('fullTextMatches');
    expectTypeOf<PostAccessor['title']>().toHaveProperty('fullTextRank');
    expectTypeOf<PostAccessor['title']>().toHaveProperty('fullTextHeadline');
  });

  test('numeric and vector fields do not', () => {
    expectTypeOf<PostAccessor['views']>().not.toHaveProperty('fullTextMatches');
    expectTypeOf<PostAccessor['embedding']>().not.toHaveProperty('fullTextMatches');
  });

  test('the tsquery parsers are not field methods', () => {
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('websearchToTsquery');
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('toTsquery');
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('plaintoTsquery');
    expectTypeOf<PostAccessor['title']>().not.toHaveProperty('phrasetoTsquery');
  });

  test('fullTextMatches returns a Boolean field with the nullability of the field', () => {
    expectTypeOf(requiredTitle.fullTextMatches(tsquery`x`)).toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', false>
    >();
    expectTypeOf<ReturnType<UserTagAccessor['note']['fullTextMatches']>>().toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', true>
    >();
  });

  test('fullTextRank returns a float4 field with the nullability of the field, so it can order results', () => {
    const rank = requiredTitle.fullTextRank(tsquery`x`);
    type RankResult = typeof rank;
    expectTypeOf<RankResult>().toEqualTypeOf<CodecField<Contract, 'pg/float4@1', false>>();
    expectTypeOf<RankResult>().toHaveProperty('desc');
    expectTypeOf<ReturnType<UserTagAccessor['note']['fullTextRank']>>().toEqualTypeOf<
      CodecField<Contract, 'pg/float4@1', true>
    >();
  });

  test('fullTextHeadline returns a text field', () => {
    const headline = requiredTitle.fullTextHeadline(tsquery`x`);
    type HeadlineResult = typeof headline;
    expectTypeOf<HeadlineResult>().toEqualTypeOf<CodecField<Contract, 'pg/text@1', false>>();
    expectTypeOf<HeadlineResult>().toHaveProperty('like');
  });

  test('the query is a tsquery from a parser or the tsquery tag, never a bare string', () => {
    const title = null as unknown as PostAccessor['title'];
    title.fullTextMatches(websearchToTsquery('alice'));
    title.fullTextMatches(toTsquery('alice & !bob'));
    title.fullTextMatches(plaintoTsquery('alice bob'));
    title.fullTextMatches(phrasetoTsquery('alice wrote'));
    title.fullTextRank(websearchToTsquery('alice', { language: 'german' }), { language: 'german' });
    title.fullTextMatches(tsquery`${'ali'}:*`);
    title.fullTextRank(tsquery({ language: 'german' })`${'ali'}:*`, { language: 'german' });
    title.fullTextHeadline(tsquery`${'ali'}:*`);
    const readBack = null as unknown as CodecTypes['pg/tsquery@1']['output'];
    title.fullTextMatches(readBack);
    // @ts-expect-error a bare string is not a tsquery; parse it first
    title.fullTextMatches('alice');
    // @ts-expect-error the same holds for rank
    title.fullTextRank('alice');
    // @ts-expect-error a number is neither a tsquery expression nor tsquery text
    title.fullTextMatches(42);
    // @ts-expect-error a text column is not a tsquery; parse it first
    title.fullTextMatches(title);
  });

  test('the language argument is one of the configurations Postgres ships with', () => {
    const title = null as unknown as PostAccessor['title'];
    const query = websearchToTsquery('alice');
    title.fullTextMatches(query, { language: 'german' });
    // @ts-expect-error 'klingon' is not a PostgreSQL text-search configuration
    title.fullTextMatches(query, { language: 'klingon' });
    // @ts-expect-error the parser checks its language the same way
    websearchToTsquery('alice', { language: 'klingon' });
  });
});

describe('operation results', () => {
  const q = websearchToTsquery('alice');

  test('an operation called on a result has the type the same rule gives', () => {
    const title = null as unknown as PostAccessor['title'];
    const note = null as unknown as UserTagAccessor['note'];
    expectTypeOf(title.fullTextHeadline(q).ilike('%<b>%')).toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', false>
    >();
    expectTypeOf(note.fullTextHeadline(q).ilike('%<b>%')).toEqualTypeOf<
      CodecField<Contract, 'pg/bool@1', true>
    >();
    expectTypeOf(note.fullTextHeadline(q).fullTextRank(q)).toEqualTypeOf<
      CodecField<Contract, 'pg/float4@1', true>
    >();
  });

  test('a comparison on a value result or on a predicate result is a Boolean field, nullable with the result', () => {
    const title = null as unknown as PostAccessor['title'];
    const note = null as unknown as UserTagAccessor['note'];
    const embedding = null as unknown as PostAccessor['embedding'];
    type Condition<N extends boolean> = CodecField<Contract, 'pg/bool@1', N>;
    expectTypeOf(title.fullTextRank(q).gt(0.1)).toEqualTypeOf<Condition<false>>();
    expectTypeOf(note.fullTextRank(q).gt(0.1)).toEqualTypeOf<Condition<true>>();
    expectTypeOf(embedding.cosineDistance([1, 2, 3]).lt(1)).toEqualTypeOf<Condition<true>>();
    expectTypeOf(note.fullTextRank(q).isNull()).toEqualTypeOf<Condition<false>>();
    expectTypeOf(embedding.cosineDistance([1, 2, 3]).eq(null)).toEqualTypeOf<Condition<false>>();
    expectTypeOf(title.ilike('%x%').eq(false)).toEqualTypeOf<Condition<false>>();
    expectTypeOf(note.ilike('%x%').eq(false)).toEqualTypeOf<Condition<true>>();
    expectTypeOf(note.ilike('%x%').isNull()).toEqualTypeOf<Condition<false>>();
    embedding.cosineDistance([1, 2, 3]).asc();
    title.fullTextRank(q).desc();
  });

  test('a result on a required field is nullable when an argument can be null', () => {
    type Condition<N extends boolean> = CodecField<Contract, 'pg/bool@1', N>;
    type Distance<N extends boolean> = CodecField<Contract, 'pg/float8@1', N>;
    const note = null as unknown as UserTagAccessor['note'];
    const required = null as unknown as CodecField<Contract, 'pg/vector@1', false>;
    const optional = null as unknown as CodecField<Contract, 'pg/vector@1', true>;

    expectTypeOf(requiredTitle.ilike(requiredTitle)).toEqualTypeOf<Condition<false>>();
    expectTypeOf(requiredTitle.ilike(note)).toEqualTypeOf<Condition<true>>();
    expectTypeOf(required.cosineDistance([1, 2, 3])).toEqualTypeOf<Distance<false>>();
    expectTypeOf(required.cosineDistance(required)).toEqualTypeOf<Distance<false>>();
    expectTypeOf(required.cosineDistance(optional)).toEqualTypeOf<Distance<true>>();
    expectTypeOf(required.cosineDistance(null)).toEqualTypeOf<Distance<true>>();
    expectTypeOf(optional.cosineDistance(required)).toEqualTypeOf<Distance<true>>();
  });

  test('where refuses a value result', () => {
    const posts = null as unknown as Collection<Contract, 'Post'>;
    // @ts-expect-error
    posts.where((p) => p.title.fullTextRank(q));
  });

  test('a predicate result is accepted by where, by and, or and not, and by fns.and', () => {
    const posts = null as unknown as Collection<Contract, 'Post'>;
    const userTags = null as unknown as Collection<Contract, 'UserTag'>;
    posts.where((p) => p.title.ilike('%orm%'));
    posts.where((p) => and(p.title.ilike('%orm%'), p.views.gt(1)));
    posts.where((p) => or(p.title.ilike('%orm%'), p.title.fullTextMatches(q)));
    posts.where((p) => not(p.title.ilike('%orm%')));
    posts.where((p, { fns }) => fns.and(p.title.ilike('%orm%'), p.title.fullTextRank(q).gt(0.1)));
    userTags.where((t, { fns }) => {
      const condition = fns.and(t.note.ilike('%x%'), t.note.fullTextMatches(q));
      expectTypeOf(condition).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', true>>();
      return condition;
    });
    posts.where((p, { fns }) => {
      const condition = fns.and(p.title.ilike('%orm%'), p.title.fullTextMatches(q));
      expectTypeOf(condition).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
      return condition;
    });
  });

  test('updateAll takes a value result of the field codec when its nullability fits', () => {
    const posts = null as unknown as Collection<Contract, 'Post'>;
    const userTags = null as unknown as Collection<Contract, 'UserTag'>;
    posts.where({ id: 1 }).updateAll((p) => ({ title: p.title.fullTextHeadline(q) }));
    // @ts-expect-error
    userTags.where({ userId: 1 }).updateAll((t) => ({ createdAt: t.note.fullTextHeadline(q) }));
    // @ts-expect-error
    posts.where({ id: 1 }).updateAll((p) => ({ title: p.title.fullTextRank(q) }));
  });

  test('a predicate result has no node methods', () => {
    const title = null as unknown as PostAccessor['title'];
    // @ts-expect-error
    title.ilike('%orm%').not();
  });
});
