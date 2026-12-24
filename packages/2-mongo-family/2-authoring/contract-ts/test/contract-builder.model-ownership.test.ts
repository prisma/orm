import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import { extractCodecLookup } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { buildMongoContractFromDefinition } from '../src/build-contract';
import { defineContract, field, model, rel } from '../src/contract-builder';
import type { ModelNode } from '../src/contract-definition';
import type { AnyModelBuilder } from '../src/contract-dsl';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const scaffold = { family: mongoFamilyPack, target: mongoTargetPack } as const;
const _id = field.scalar(type.ObjectId());
const text = field.scalar(type.String());

function errorOf(...models: readonly AnyModelBuilder[]) {
  try {
    defineContract({
      ...scaffold,
      models: Object.fromEntries(models.map((builder) => [builder.__name, builder])),
    });
  } catch (error) {
    const { code, message, meta } = error as { code: string; message: string; meta: unknown };
    return { code, message, meta };
  }
  return undefined;
}

const Task = model('Task', {
  collection: 'tasks',
  fields: { _id, kind: text, title: text },
  relations: { notes: rel.hasMany('Note') },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const Note = model('Note', { owner: Task, fields: { text } });
const Bug = model('Bug', { base: Task, fields: { severity: text } });
const Post = model('Post', {
  collection: 'posts',
  fields: { _id },
  relations: { comments: rel.hasMany('Comment') },
});
const User = model('User', { collection: 'users', fields: { _id } });

describe('an embed relation to a model that does not belong to the embedding model', () => {
  it.each([
    ['names no owner', model('Comment', { fields: { text } })],
    ['belongs to another model', model('Comment', { owner: User, fields: { text } })],
  ])('is refused when the target %s', (_label, Comment) => {
    expect(errorOf(Post, User, Comment)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Post.comments" embeds model "Comment", but "Comment" does not belong to "Post". If only "Post" embeds it, set owner: \'Post\' on "Comment". Otherwise use a value object.',
      meta: {
        modelName: 'Post',
        relationName: 'comments',
        embeddedModel: 'Comment',
        reason: 'embedded-model-not-owned',
      },
    });
  });

  it('is refused when the target has a collection', () => {
    expect(errorOf(Post, model('Comment', { collection: 'comments', fields: { _id } }))).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Post.comments" embeds model "Comment", but "Comment" is stored in collection "comments". Give the relation { from, to } to refer to its documents, or use a value object to hold a copy.',
      meta: {
        modelName: 'Post',
        relationName: 'comments',
        embeddedModel: 'Comment',
        reason: 'embedded-model-has-collection',
      },
    });
  });

  it('is accepted for each relation to a target the embedding model owns, at any depth', () => {
    const Order = model('Order', {
      collection: 'orders',
      fields: { _id },
      relations: { lines: rel.hasMany('Line'), returns: rel.hasMany('Line') },
    });
    const Line = model('Line', {
      owner: Order,
      fields: { sku: text },
      relations: { tax: rel.hasOne('Tax') },
    });
    const Tax = model('Tax', { owner: Line, fields: { rate: text } });
    expect(errorOf(Order, Line, Tax)).toBeUndefined();
  });
});

describe('a model with an owner', () => {
  it.each([
    ['its owner embeds it', Post],
    ['no relation points at it', model('Post', { collection: 'posts', fields: { _id } })],
  ])('is refused when it also has a collection and %s', (_label, owner) => {
    const Comment = model('Comment', { owner: 'Post', collection: 'comments', fields: { _id } });
    expect(errorOf(owner, Comment)).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      message:
        'Model "Comment" has owner "Post" and collection "comments", but a model is stored in one place only. If "Post" embeds it, remove the collection. Otherwise remove the owner.',
      meta: {
        modelName: 'Comment',
        owner: 'Post',
        collection: 'comments',
        reason: 'owned-model-has-collection',
      },
    });
  });

  it('is refused when it is a variant', () => {
    const OwnedBug = model('Bug', { base: Task, owner: 'User', fields: { severity: text } });
    expect(errorOf(Task, Note, User, OwnedBug)).toEqual({
      code: 'CONTRACT.COLLECTION_INVALID',
      message:
        'Model "Bug" has owner "User", but it is a variant of "Task" and is stored with it. Remove the owner.',
      meta: { modelName: 'Bug', owner: 'User', baseModel: 'Task', reason: 'owner-on-variant' },
    });
  });

  it.each(['Post', 'User'])('is refused as the target of a reference from "%s"', (from) => {
    const Referring = model(from, {
      collection: 'referring',
      fields: { _id },
      relations: { comments: rel.hasMany('Comment', { from: '_id', to: 'parentId' }) },
    });
    const Comment = model('Comment', { owner: 'Post', fields: { parentId: _id } });
    const others = from === 'Post' ? [] : [model('Post', { collection: 'posts', fields: { _id } })];
    expect(errorOf(Referring, Comment, ...others)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message: `Relation "${from}.comments" refers to documents of model "Comment", but "Comment" is stored inside "Post" and has no collection. Remove the relation, or store "Comment" in a collection instead of inside "Post".`,
      meta: {
        modelName: from,
        relationName: 'comments',
        targetModel: 'Comment',
        owner: 'Post',
        reason: 'reference-to-owned-model',
      },
    });
  });
});

describe('an embed relation that would store a model inside itself', () => {
  const wayOut =
    'A model cannot be stored inside its own documents. Use a value object, which may contain itself.';

  it.each([
    ['has a collection', { collection: 'nodes' }],
    ['names itself as its owner', { owner: 'Node' }],
    ['has neither', {}],
  ])('is refused when a model that embeds itself %s', (_label, stored) => {
    const Node = model('Node', {
      ...stored,
      fields: { label: text },
      relations: { children: rel.hasMany('Node') },
    });
    expect(errorOf(Node)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message: `Relation "Node.children" embeds model "Node" in itself. ${wayOut}`,
      meta: {
        modelName: 'Node',
        relationName: 'children',
        embeddedModel: 'Node',
        reason: 'embedded-model-contains-itself',
      },
    });
  });

  it.each([
    ['has a collection', { collection: 'folders' }],
    ['has neither an owner nor a collection', {}],
  ])('is refused from an owned model to its owner, when the owner %s', (_label, stored) => {
    const Folder = model('Folder', {
      ...stored,
      fields: { name: text },
      relations: { files: rel.hasMany('File') },
    });
    const File = model('File', {
      owner: Folder,
      fields: { title: text },
      relations: { folder: rel.hasOne('Folder') },
    });
    expect(errorOf(Folder, File)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message: `Relation "File.folder" embeds model "Folder", but "File" is stored inside "Folder". ${wayOut}`,
      meta: {
        modelName: 'File',
        relationName: 'folder',
        embeddedModel: 'Folder',
        reason: 'embedded-model-contains-itself',
      },
    });
  });

  it.each([
    ['two', ['A', 'B']],
    ['three', ['A', 'B', 'C']],
  ])('is refused when %s models own and embed each other in a ring', (_label, names) => {
    const ring = names.map((name, index) =>
      model(name, {
        owner: names.at(index - 1) ?? '',
        fields: { label: text },
        relations: { next: rel.hasOne(names[(index + 1) % names.length] ?? '') },
      }),
    );
    expect(errorOf(...ring)?.message).toBe(
      `Relation "A.next" embeds model "B", but "A" is stored inside "B". ${wayOut}`,
    );
  });
});

it('names the ring, not the owner, when the ring starts below a root', () => {
  const Site = model('Site', {
    collection: 'sites',
    fields: { _id },
    relations: { menu: rel.hasOne('Menu') },
  });
  const Menu = model('Menu', {
    owner: Site,
    fields: { label: text },
    relations: { items: rel.hasMany('MenuItem') },
  });
  const MenuItem = model('MenuItem', {
    owner: Menu,
    fields: { label: text },
    relations: { submenu: rel.hasOne('Menu') },
  });
  expect(errorOf(Site, Menu, MenuItem)?.message).toBe(
    'Relation "MenuItem.submenu" embeds model "Menu", but "MenuItem" is stored inside "Menu". A model cannot be stored inside its own documents. Use a value object, which may contain itself.',
  );
});

it('refuses an embed relation to a variant', () => {
  const Release = model('Release', {
    collection: 'releases',
    fields: { _id },
    relations: { bug: rel.hasOne(Bug) },
  });
  expect(errorOf(Task, Note, Bug, Release)).toEqual({
    code: 'CONTRACT.RELATION_INVALID',
    message:
      'Relation "Release.bug" embeds model "Bug", but "Bug" is a variant of "Task" and is stored with it. Use a value object instead.',
    meta: {
      modelName: 'Release',
      relationName: 'bug',
      embeddedModel: 'Bug',
      reason: 'embedded-model-is-variant',
    },
  });
});

it.each([
  ['reports', 'Report'],
  ['notes', 'Report'],
  ['title', 'Report'],
  ['subtasks', 'Bug'],
  ['parent', 'Task'],
  ['reporter', 'User'],
])('refuses embed relation "%s" of a variant to model "%s"', (relation, target) => {
  const Report = model('Report', { owner: 'Bug', fields: { trace: text } });
  const BugEmbedding = model('Bug', {
    base: Task,
    fields: { severity: text },
    relations: { [relation]: rel.hasMany(target) },
  });
  expect(errorOf(Task, Note, BugEmbedding, Report, User)).toEqual({
    code: 'CONTRACT.RELATION_INVALID',
    message: `Relation "Bug.${relation}" embeds model "${target}", but "Bug" is a variant of "Task", and Prisma reads and writes only the embedded models of the base. Use an optional value object field on "Bug" instead.`,
    meta: {
      modelName: 'Bug',
      relationName: relation,
      embeddedModel: target,
      reason: 'embed-relation-on-variant',
    },
  });
});

it('refuses every model and relation at fault, for a source that writes no validators too', () => {
  const codecLookup = extractCodecLookup([mongoFamilyPack, mongoTargetPack]);
  const { support } = assembleDataTypeSupport(
    [mongoFamilyPack, mongoTargetPack],
    (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
  );
  const embed = (relationName: string, toModel: string) =>
    ({ relationName, toModel, cardinality: '1:N', nullable: undefined }) as const;
  const models: readonly ModelNode[] = [
    { modelName: 'Post', collection: 'posts', fields: [], relations: [embed('tags', 'Tag')] },
    { modelName: 'Tag', fields: [], relations: [embed('tags', 'Tag'), embed('posts', 'Post')] },
    { modelName: 'Comment', owner: 'Post', collection: 'comments', fields: [] },
  ];
  const built = buildMongoContractFromDefinition(
    { target: mongoTargetPack, models, writesCollectionValidators: false, warnings: undefined },
    codecLookup,
    support,
  );
  expect(built.ok ? [] : built.failure.refusals).toEqual([
    {
      kind: 'embeddedModelNotOwned',
      key: { kind: 'relation', model: 'Post', relation: 'tags' },
      embeddedModel: 'Tag',
      owner: undefined,
    },
    {
      kind: 'embeddedModelContainsItself',
      key: { kind: 'relation', model: 'Tag', relation: 'tags' },
      embeddedModel: 'Tag',
    },
    {
      kind: 'embeddedModelHasCollection',
      key: { kind: 'relation', model: 'Tag', relation: 'posts' },
      embeddedModel: 'Post',
      collection: 'posts',
    },
    {
      kind: 'ownedModelWithCollection',
      key: { kind: 'model', model: 'Comment' },
      owner: 'Post',
      collection: 'comments',
    },
  ]);
});
