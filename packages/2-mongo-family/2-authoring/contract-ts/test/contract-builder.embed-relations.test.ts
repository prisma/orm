import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { assembleDataTypeSupport } from '@internal/framework-components/authoring';
import { extractCodecLookup } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { buildMongoContractFromDefinition } from '../src/build-contract';
import { defineContract, field, model, rel, valueObject } from '../src/contract-builder';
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
  storageRelations: { notes: { field: 'task_notes' } },
  fields: { _id, kind: text, title: text.mongo({ field: 't' }) },
  relations: { notes: rel.hasMany('Note') },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const Note = model('Note', { owner: Task, fields: { text } });
const Bug = model('Bug', { base: Task, fields: { severity: text } });
const Report = model('Report', { owner: 'Bug', fields: { trace: text } });

describe('an embed relation to a model that does not belong to the embedding model', () => {
  const Post = model('Post', {
    collection: 'posts',
    fields: { _id },
    relations: { comments: rel.hasMany('Comment') },
  });
  const meta = {
    modelName: 'Post',
    relationName: 'comments',
    embeddedModel: 'Comment',
    reason: 'embedded-model-not-owned',
  };

  it('is refused when the target names no owner', () => {
    expect(errorOf(Post, model('Comment', { fields: { text } }))).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Post.comments" embeds model "Comment", but "Comment" does not say which model it belongs to. Add owner: \'Post\' to model "Comment". If several models hold this data, use a value object instead.',
      meta,
    });
  });

  it('is refused when the target belongs to another model', () => {
    const User = model('User', { collection: 'users', fields: { _id } });
    expect(errorOf(Post, User, model('Comment', { owner: User, fields: { text } }))).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Post.comments" embeds model "Comment", but "Comment" belongs to model "User", and a model is stored in one place only. Declare a separate model with owner: \'Post\', or use a value object, which several models can hold.',
      meta,
    });
  });

  it('is refused when the target has a collection', () => {
    const Comment = model('Comment', { collection: 'comments', fields: { _id, text } });
    expect(errorOf(Post, Comment)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Post.comments" embeds model "Comment", but "Comment" is stored in its own collection "comments", and a model is stored in one place only. To refer to the documents of "comments", give the relation { from, to }. To store "Comment" only inside "Post", remove its collection and set owner: \'Post\'. To keep a copy of its data in "Post", use a value object.',
      meta,
    });
  });

  it('is refused when the target has the right owner and also a collection', () => {
    const Comment = model('Comment', { owner: Post, collection: 'comments', fields: { text } });
    expect(errorOf(Post, Comment)?.message).toContain(
      'To store "Comment" only inside "Post", remove its collection. To keep',
    );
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

  it('is accepted from a variant to a target the variant owns', () => {
    const BugWithReports = model('Bug', {
      base: Task,
      fields: { severity: text },
      relations: { reports: rel.hasMany(Report) },
    });
    expect(errorOf(Task, Note, BugWithReports, Report)).toBeUndefined();
  });
});

describe('an embed relation that would store a model inside itself', () => {
  it('is refused when a model embeds itself', () => {
    const Node = model('Node', {
      collection: 'nodes',
      fields: { _id, label: text },
      relations: { children: rel.hasMany('Node') },
    });
    expect(errorOf(Node)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message:
        'Relation "Node.children" embeds model "Node" in itself. A model cannot be stored inside its own documents. To refer to other documents, store "Node" in a collection and give the relation { from, to }. To nest data inside one document, use a value object, which may contain itself.',
      meta: {
        modelName: 'Node',
        relationName: 'children',
        embeddedModel: 'Node',
        reason: 'embedded-model-contains-itself',
      },
    });
  });

  it('is refused when a model names itself as its owner', () => {
    const Node = model('Node', {
      owner: 'Node',
      fields: { label: text },
      relations: { children: rel.hasMany('Node') },
    });
    expect(errorOf(Node)?.meta).toMatchObject({ reason: 'embedded-model-contains-itself' });
  });

  it('is refused when two models each own and embed the other', () => {
    const Folder = model('Folder', {
      owner: 'File',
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
      message:
        'Relation "Folder.files" embeds model "File", but "Folder" is itself stored inside "File". A model cannot be stored inside its own documents. To refer to other documents, store "File" in a collection and give the relation { from, to }. To nest data inside one document, use a value object, which may contain itself.',
      meta: {
        modelName: 'Folder',
        relationName: 'files',
        embeddedModel: 'File',
        reason: 'embedded-model-contains-itself',
      },
    });
  });

  it('is refused when two models embed each other and one has a collection', () => {
    const Folder = model('Folder', {
      collection: 'folders',
      fields: { _id },
      relations: { files: rel.hasMany('File') },
    });
    const File = model('File', {
      owner: Folder,
      fields: { title: text },
      relations: { folder: rel.hasOne(Folder) },
    });
    expect(errorOf(Folder, File)?.message).toContain(
      'Relation "File.folder" embeds model "Folder", but "Folder" is stored in its own collection "folders"',
    );
  });

  it('is replaced by a value object that contains itself', () => {
    const Child = valueObject('Child', {
      fields: { label: text, children: field.valueObject('Child').many().optional() },
    });
    const Node = model('Node', {
      collection: 'nodes',
      fields: { _id, label: text, children: field.valueObject(Child).many().optional() },
    });
    const contract = defineContract({
      ...scaffold,
      models: { Node },
      valueObjects: { Child },
    });
    expect(contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries).toHaveProperty(
      'valueObject.Child.fields.children',
    );
  });
});

it('refuses an embed relation to a variant', () => {
  const Post = model('Post', {
    collection: 'posts',
    fields: { _id },
    relations: { bug: rel.hasOne(Bug) },
  });
  expect(errorOf(Task, Note, Bug, Post)).toEqual({
    code: 'CONTRACT.RELATION_INVALID',
    message:
      'Relation "Post.bug" embeds model "Bug", but "Bug" is a variant of "Task" and is stored with it. To refer to its documents, relate "Post" to "Task" with { from, to }. To store its data inside "Post", use a value object, or a separate model with owner: \'Post\'.',
    meta: {
      modelName: 'Post',
      relationName: 'bug',
      embeddedModel: 'Bug',
      reason: 'embedded-model-is-variant',
    },
  });
});

describe('an embed relation of a variant that clashes with its base', () => {
  function bugEmbedding(relation: string, storedName?: string) {
    return model('Bug', {
      base: Task,
      ...(storedName === undefined
        ? {}
        : { storageRelations: { [relation]: { field: storedName } } }),
      fields: { severity: text },
      relations: { [relation]: rel.hasMany(Report) },
    });
  }

  it.each([
    ['stored under its own name', undefined],
    ['stored under the name the base stores its relation under', 'task_notes'],
    ['stored under a name the base does not use', 'bug_notes'],
  ])('is refused when it has the name of a base relation, %s', (_label, storedName) => {
    expect(errorOf(Task, Note, bugEmbedding('notes', storedName), Report)).toEqual({
      code: 'CONTRACT.NAME_DUPLICATE',
      message:
        'Variant model "Bug" embeds a model through relation "notes", but its base "Task" already has a relation "notes". A variant has its base\'s relations too, so give this relation another name.',
      meta: {
        kind: 'relation',
        name: 'notes',
        first: 'Task.notes',
        second: 'Bug.notes',
        reason: 'relation-name-shared-with-base',
      },
    });
  });

  it.each([
    ['embed relation', 'task_notes', 'relation "notes"', 'Task.notes'],
    ['field', 't', 'field "title"', 'Task.title'],
  ])(
    'is refused when it is stored under the stored name of a base %s',
    (_member, storedName, label, first) => {
      expect(errorOf(Task, Note, bugEmbedding('reports', storedName), Report)).toEqual({
        code: 'CONTRACT.NAME_DUPLICATE',
        message: `Variant model "Bug" relation "reports" is stored as "${storedName}", which its base "Task" stores ${label} under. A variant's documents hold its base's fields and embedded models too, so give the relation another stored name in storageRelations.`,
        meta: {
          kind: 'relation',
          name: storedName,
          first,
          second: 'Bug.reports',
          reason: 'stored-name-shared-with-base',
        },
      });
    },
  );
});

it('refuses every embed relation at fault, for a source that writes no validators too', () => {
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
      collection: undefined,
    },
    {
      kind: 'embeddedModelContainsItself',
      key: { kind: 'relation', model: 'Tag', relation: 'tags' },
      embeddedModel: 'Tag',
    },
    {
      kind: 'embeddedModelNotOwned',
      key: { kind: 'relation', model: 'Tag', relation: 'posts' },
      embeddedModel: 'Post',
      owner: undefined,
      collection: 'posts',
    },
  ]);
});
