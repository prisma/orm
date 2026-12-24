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
        'Relation "Post.comments" embeds model "Comment", but "Comment" belongs to model "User", and a model is stored in one place only. If only "Post" embeds it, set owner: \'Post\'. Otherwise declare a separate model with owner: \'Post\', or use a value object, which several models can hold.',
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
        'Relation "Node.children" embeds model "Node" in itself. A model cannot be stored inside its own documents. To refer to other documents, give the relation { from, to }. To nest data inside one document, use a value object, which may contain itself.',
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
    expect(errorOf(Node)).toMatchObject({
      message: expect.stringContaining(
        'To refer to other documents, store "Node" in a collection and give the relation { from, to }.',
      ),
      meta: { reason: 'embedded-model-contains-itself' },
    });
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

  it('is refused when three models own and embed each other in a ring', () => {
    const ring = (name: string, owner: string, embedded: string) =>
      model(name, {
        owner,
        fields: { label: text },
        relations: { next: rel.hasOne(embedded) },
      });
    expect(errorOf(ring('A', 'C', 'B'), ring('B', 'A', 'C'), ring('C', 'B', 'A'))).toMatchObject({
      message: expect.stringContaining(
        'Relation "A.next" embeds model "B", but "A" is itself stored inside "B".',
      ),
      meta: { reason: 'embedded-model-contains-itself' },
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

describe('an embed relation of a variant', () => {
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

  const refused =
    'but "Bug" is a variant of "Task", and Prisma reads and writes only the embedded models of the base.';
  const moveOrReplace =
    'If every document of "Task" may hold the data, move the relation to "Task" and set owner: \'Task\' on model "Report". Otherwise replace it with a value object field on "Bug". Either way, use a name that "Task" does not use.';
  const keepStoredName = (storedName: string) =>
    ` If documents already hold the data, keep its stored name "${storedName}": a relation takes it in storageRelations, a field with .mongo({ field: '${storedName}' }).`;

  it.each([
    ['nothing else uses', 'reports', undefined, keepStoredName('reports')],
    ['stored under another', 'reports', 'bug_reports', keepStoredName('bug_reports')],
    ['a field of its base has', 'title', undefined, keepStoredName('title')],
    ['a relation of its base has, so documents hold none of it', 'notes', 'bug_notes', ''],
  ])('is refused under a name %s', (_label, relation, storedName, storedNameAdvice) => {
    expect(errorOf(Task, Note, bugEmbedding(relation, storedName), Report)).toEqual({
      code: 'CONTRACT.RELATION_INVALID',
      message: `Relation "Bug.${relation}" embeds model "Report", ${refused} ${moveOrReplace}${storedNameAdvice}`,
      meta: {
        modelName: 'Bug',
        relationName: relation,
        embeddedModel: 'Report',
        reason: 'embed-relation-on-variant',
      },
    });
  });

  const User = model('User', { collection: 'users', fields: { _id } });
  const Address = model('Address', { owner: User, fields: { text } });
  const inside =
    'To store the data inside "Bug", replace the relation with a value object field, under a name that "Task" does not use. If documents already hold the data, keep its stored name "held": give the field .mongo({ field: \'held\' }).';
  const referTo = (name: string) =>
    `To refer to documents of "${name}", relate "Bug" to "${name}" with { from, to }. `;

  it.each([
    ['the variant itself', 'Bug', referTo('Task')],
    ['its base', 'Task', referTo('Task')],
    ['a model with a collection', 'User', referTo('User')],
    ['a model that belongs to another', 'Address', ''],
  ])('is not said to move to the base when it embeds %s', (_label, target, reference) => {
    const BugHolding = model('Bug', {
      base: Task,
      fields: { severity: text },
      relations: { held: rel.hasMany(target) },
    });
    expect(errorOf(Task, Note, BugHolding, User, Address)?.message).toBe(
      `Relation "Bug.held" embeds model "${target}", ${refused} ${reference}${inside}`,
    );
  });

  it('is replaced by a relation of the base, or by a value object field of the variant', () => {
    const TaskWithReports = model('Task', {
      collection: 'tasks',
      fields: { _id, kind: text },
      relations: { reports: rel.hasMany('Report') },
      discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
    });
    const ReportOfTask = model('Report', { owner: 'Task', fields: { trace: text } });
    expect(errorOf(TaskWithReports, Bug, ReportOfTask)).toBeUndefined();

    const BugReport = valueObject('BugReport', { fields: { trace: text } });
    const BugWithField = model('Bug', {
      base: Task,
      fields: {
        severity: text,
        reports: field.valueObject(BugReport).many().optional().mongo({ field: 'bug_reports' }),
      },
    });
    expect(() =>
      defineContract({
        ...scaffold,
        models: { Task, Note, Bug: BugWithField },
        valueObjects: { BugReport },
      }),
    ).not.toThrow();
  });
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
      collection: undefined,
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
