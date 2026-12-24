import { describe, expect, it } from 'vitest';
import { defineContract, field, model, rel } from '../src/contract-builder';
import type { AnyFieldBuilder, AnyModelBuilder, AnyRelationBuilder } from '../src/contract-dsl';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const objectId = () => field.scalar(type.ObjectId());
const id = () => objectId().mongo({ field: '_id' });
const text = () => field.scalar(type.String());

function build(models: Record<string, AnyModelBuilder>) {
  return defineContract({ family: mongoFamilyPack, target: mongoTargetPack, models });
}

type Relations = Record<string, AnyRelationBuilder>;

function postAndTag(
  postRelations: Relations,
  fields: {
    readonly post?: Record<string, AnyFieldBuilder>;
    readonly tag?: Record<string, AnyFieldBuilder>;
  } = {},
) {
  return () =>
    build({
      Post: model('Post', {
        collection: 'posts',
        fields: { id: id(), tagIDs: objectId().many(), ...fields.post },
        relations: postRelations,
      }),
      Tag: model('Tag', { collection: 'tags', fields: { id: id(), ...fields.tag } }),
    });
}

function refusalOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    const { code, message, meta } = error as { code: string; message: string; meta: unknown };
    return { code, message, meta };
  }
  throw new Error('expected a refusal');
}

const refused = (relationName: string, reason: string, message: string) => ({
  code: 'CONTRACT.RELATION_INVALID',
  message: `Relation "Post.${relationName}" ${message}`,
  meta: { modelName: 'Post', relationName, reason },
});

describe('defineContract — a relation over a list of ids', () => {
  it('is a to-many relation, from the list and to it', () => {
    const contract = build({
      Post: model('Post', {
        collection: 'posts',
        fields: { id: id(), tagIDs: objectId().many() },
        relations: { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
      }),
      Tag: model('Tag', {
        collection: 'tags',
        fields: { id: id() },
        relations: { posts: rel.hasMany('Post', { from: 'id', to: 'tagIDs' }) },
      }),
    });
    const models: Record<string, { readonly relations: unknown }> =
      contract.domain.namespaces.unbound.models;

    expect(models['Post']?.relations).toEqual({
      tags: {
        to: { namespace: 'unbound', model: 'Tag' },
        cardinality: '1:N',
        on: { localFields: ['tagIDs'], targetFields: ['id'] },
      },
    });
    expect(models['Tag']?.relations).toEqual({
      posts: {
        to: { namespace: 'unbound', model: 'Post' },
        cardinality: '1:N',
        on: { localFields: ['id'], targetFields: ['tagIDs'] },
      },
    });
  });

  it('may itself be optional', () => {
    expect(
      postAndTag(
        { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
        { post: { tagIDs: objectId().many().optional() } },
      ),
    ).not.toThrow();
  });

  it.each<[string, Relations]>([
    ['belongsTo from the list', { tag: rel.belongsTo('Tag', { from: 'tagIDs', to: 'id' }) }],
    ['hasOne from the list', { tag: rel.hasOne('Tag', { from: 'tagIDs', to: 'id' }) }],
  ])('refuses %s', (_case, relations) => {
    expect(refusalOf(postAndTag(relations))).toEqual(
      refused(
        'tag',
        'to-one-over-list',
        'loads one document, but it joins on "Post.tagIDs", which is a list, so several documents can match. Use rel.hasMany.',
      ),
    );
  });

  it('refuses a relation to one document that refers to a list', () => {
    expect(
      refusalOf(
        postAndTag(
          { tag: rel.hasOne('Tag', { from: 'id', to: 'postIDs' }) },
          { tag: { postIDs: objectId().many() } },
        ),
      ),
    ).toMatchObject({ meta: { relationName: 'tag', reason: 'to-one-over-list' } });
  });

  it('refuses a list on both sides', () => {
    expect(
      refusalOf(
        postAndTag(
          { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'postIDs' }) },
          { tag: { postIDs: objectId().many() } },
        ),
      ),
    ).toEqual(
      refused(
        'tags',
        'two-lists',
        'joins two lists, "Post.tagIDs" and "Tag.postIDs". Join a list to a field that holds one value, such as the id.',
      ),
    );
  });

  it('refuses a list beside another joined field', () => {
    expect(
      refusalOf(
        postAndTag(
          { tags: rel.hasMany('Tag', { from: ['orgId', 'tagIDs'], to: ['orgId', 'id'] }) },
          { post: { orgId: text() }, tag: { orgId: text() } },
        ),
      ),
    ).toEqual(
      refused(
        'tags',
        'list-beside-other-field',
        'joins on the list "Post.tagIDs" together with another field. Join on the list alone.',
      ),
    );
  });

  it('refuses an optional field on the other side', () => {
    expect(
      refusalOf(
        postAndTag(
          { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'code' }) },
          { tag: { code: objectId().optional() } },
        ),
      ),
    ).toEqual(
      refused(
        'tags',
        'optional-beside-list',
        'joins the list "Post.tagIDs" to "Tag.code", which is optional. MongoDB matches a missing value to every document that lacks the other, so it would load documents that are not related. Make "Tag.code" required, or join on a required field.',
      ),
    );
  });

  it('refuses a list whose elements never equal the other field', () => {
    expect(
      refusalOf(
        postAndTag(
          { tags: rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }) },
          { post: { tagIDs: text().many() } },
        ),
      ),
    ).toMatchObject({ meta: { relationName: 'tags', reason: 'types-never-equal' } });
  });

  const inheriting = (
    postFields: Record<string, AnyFieldBuilder>,
    relation: AnyRelationBuilder,
  ) => {
    const Doc = model('Doc', {
      collection: 'docs',
      fields: { id: id(), kind: text(), tagIDs: objectId().many() },
      discriminator: { field: 'kind', variants: { Post: { value: 'post' } } },
    });
    return () =>
      build({
        Doc,
        Post: model('Post', { base: Doc, fields: postFields, relations: { tags: relation } }),
        Tag: model('Tag', { collection: 'tags', fields: { id: id(), docId: objectId() } }),
      });
  };

  it.each([
    ['hasMany over an inherited list', rel.hasMany('Tag', { from: 'tagIDs', to: 'id' }), 'tagIDs'],
    ['hasMany from an inherited id', rel.hasMany('Tag', { from: 'id', to: 'docId' }), 'id'],
    ['belongsTo from an inherited field', rel.belongsTo('Tag', { from: 'id', to: 'docId' }), 'id'],
  ])('refuses %s, which the stored contract cannot join on', (_case, relation, fieldName) => {
    expect(refusalOf(inheriting({ title: text() }, relation))).toEqual(
      refused(
        'tags',
        'joined-field-inherited',
        `joins on "Post.${fieldName}", which "Post" only inherits from its base "Doc". Repeat the field in "Post", exactly as the base declares it.`,
      ),
    );
  });

  it('accepts a list the variant repeats from its base', () => {
    expect(
      inheriting({ tagIDs: objectId().many() }, rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })),
    ).not.toThrow();
  });
});

describe('defineContract — two joined fields that never match', () => {
  it.each<[string, Relations]>([
    ['belongsTo', { main: rel.belongsTo('Tag', { from: 'mainId', to: 'id' }) }],
    ['hasOne', { main: rel.hasOne('Tag', { from: 'mainId', to: 'id' }) }],
    ['hasMany', { main: rel.hasMany('Tag', { from: 'mainId', to: 'id' }) }],
  ])('refuses %s from text to an ObjectId', (_case, relations) => {
    expect(refusalOf(postAndTag(relations, { post: { mainId: text() } }))).toEqual(
      refused(
        'main',
        'types-never-equal',
        'can never find a document: "Post.mainId" is stored as BSON string and "Tag.id" as BSON objectId, and MongoDB never matches the two. Give both fields the same type, or remove the relation.',
      ),
    );
  });

  it('refuses a join on several fields when one pair never matches', () => {
    expect(
      refusalOf(
        postAndTag(
          { main: rel.belongsTo('Tag', { from: ['org', 'mainId'], to: ['org', 'id'] }) },
          { post: { org: text(), mainId: text() }, tag: { org: text() } },
        ),
      ),
    ).toMatchObject({ meta: { relationName: 'main', reason: 'types-never-equal' } });
  });

  it.each([
    ['Int32 and Int64', field.scalar(type.Int32()), field.scalar(type.Int64BigInt())],
    ['Double and Decimal128', field.scalar(type.Double()), field.scalar(type.Decimal128())],
    ['ObjectId and Bson', objectId(), field.scalar(type.Bson())],
  ])('accepts %s', (_case, local, target) => {
    expect(
      postAndTag(
        { main: rel.belongsTo('Tag', { from: 'code', to: 'code' }) },
        { post: { code: local }, tag: { code: target } },
      ),
    ).not.toThrow();
  });
});
