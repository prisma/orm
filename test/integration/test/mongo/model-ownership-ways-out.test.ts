import { readFileSync } from 'node:fs';
import mongoAdapterControl from '@internal/adapter-mongo/control';
import mongoDriverControl from '@internal/driver-mongo/control';
import { mongoFamilyDescriptor } from '@internal/family-mongo/control';
import { createControlStack } from '@internal/framework-components/control';
import {
  defineContract,
  field,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import type { MongoContract } from '@internal/mongo-contract';
import { type MongoTargetContract, mongoTargetDescriptor } from '@internal/target-mongo/control';
import { describe, expect, it } from 'vitest';

const family = mongoFamilyDescriptor.create(
  createControlStack({
    family: mongoFamilyDescriptor,
    target: mongoTargetDescriptor,
    adapter: mongoAdapterControl,
    driver: mongoDriverControl,
    extensions: [],
  }),
);

function emitted(contract: unknown): MongoContract {
  const written = mongoTargetDescriptor.contractSerializer.serializeContract(
    contract as MongoTargetContract,
  );
  return family.deserializeContract(JSON.parse(JSON.stringify(written))) as MongoContract;
}

const _id = field.scalar(type.ObjectId());
const text = field.scalar(type.String());

const Post = model('Post', {
  collection: 'posts',
  fields: { _id, title: text },
  relations: { comments: rel.hasMany('Comment') },
});
const PostAlone = model('Post', { collection: 'posts', fields: { _id, title: text } });
const PostReferring = model('Post', {
  collection: 'posts',
  fields: { _id, title: text },
  relations: { comments: rel.hasMany('Comment', { from: '_id', to: 'postId' }) },
});
const CommentValue = valueObject('CommentValue', { fields: { text } });
const PostHoldingValue = model('Post', {
  collection: 'posts',
  fields: { _id, title: text, comments: field.valueObject(CommentValue).many().optional() },
});
const CommentOwned = model('Comment', { owner: 'Post', fields: { postId: _id, text } });
const CommentStored = model('Comment', {
  collection: 'comments',
  fields: { _id, postId: _id, text },
});
const CommentBoth = model('Comment', {
  owner: 'Post',
  collection: 'comments',
  fields: { _id, postId: _id, text },
});
const CommentUnderItsName = model('Comment', {
  collection: 'Comment',
  fields: { _id, postId: _id, text },
});
const CommentUnowned = model('Comment', { fields: { postId: _id, text } });

const Child = valueObject('Child', {
  fields: { label: text, children: field.valueObject('Child').many().optional() },
});
const NodeEmbedding = model('Node', {
  collection: 'nodes',
  fields: { _id, label: text },
  relations: { children: rel.hasMany('Node') },
});
const NodeReferring = model('Node', {
  collection: 'nodes',
  fields: { _id, label: text, parentId: field.scalar(type.ObjectId()).optional() },
  relations: { children: rel.hasMany('Node', { from: '_id', to: 'parentId' }) },
});
const NodeHoldingValue = model('Node', {
  collection: 'nodes',
  fields: { _id, label: text, children: field.valueObject(Child).many().optional() },
});
const Site = model('Site', {
  collection: 'sites',
  fields: { _id },
  relations: { menu: rel.hasOne('Menu') },
});
const MenuEmbedding = model('Menu', {
  owner: 'Site',
  fields: { label: text },
  relations: { submenus: rel.hasMany('Menu') },
});
const MenuHoldingValue = model('Menu', {
  owner: 'Site',
  fields: { label: text, submenus: field.valueObject(Child).many().optional() },
});

const Task = model('Task', {
  collection: 'tasks',
  fields: { _id, kind: text },
  relations: { notes: rel.hasMany('Note') },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const Note = model('Note', { owner: 'Task', fields: { text } });
const Bug = model('Bug', { base: Task, fields: { severity: text } });
const BugOwned = model('Bug', { base: Task, owner: 'Release', fields: { severity: text } });
const Report = model('Report', { owner: 'Bug', fields: { trace: text } });
const BugEmbedding = model('Bug', {
  base: Task,
  fields: { severity: text },
  relations: { notes: rel.hasMany('Report') },
});
const ReportValue = valueObject('ReportValue', { fields: { trace: text } });
const BugHoldingValue = model('Bug', {
  base: Task,
  fields: { severity: text, bugNotes: field.valueObject(ReportValue).many().optional() },
});
const Release = model('Release', { collection: 'releases', fields: { _id } });
const BugValue = valueObject('BugValue', { fields: { severity: text } });
const ReleaseHoldingValue = model('Release', {
  collection: 'releases',
  fields: { _id, bug: field.valueObject(BugValue).optional() },
});
const releaseEmbedding = (target: string) =>
  model('Release', {
    collection: 'releases',
    fields: { _id },
    relations: { bug: rel.hasOne(target) },
  });
const OwnedTask = model('Task', {
  owner: 'Release',
  fields: { kind: text },
  discriminator: { field: 'kind', variants: { Bug: { value: 'bug' } } },
});
const BugOfOwnedTask = model('Bug', { base: 'Task', fields: { severity: text, releaseId: _id } });
const ReleaseReferring = model('Release', {
  collection: 'releases',
  fields: { _id },
  relations: { bugs: rel.hasMany('Bug', { from: '_id', to: 'releaseId' }) },
});

const cases: readonly {
  readonly reason: string;
  readonly refused: () => unknown;
  readonly waysOut: Readonly<Record<string, () => unknown>>;
}[] = [
  {
    reason: 'embedded-model-not-owned',
    refused: () => defineContract({ models: { Post, Comment: CommentUnowned } }),
    waysOut: {
      'set the owner': () => defineContract({ models: { Post, Comment: CommentOwned } }),
      'use a value object': () =>
        defineContract({
          models: { Post: PostHoldingValue },
          valueObjects: { CommentValue },
        }),
    },
  },
  {
    reason: 'embedded-model-has-collection',
    refused: () => defineContract({ models: { Post, Comment: CommentStored } }),
    waysOut: {
      'give the relation { from, to }': () =>
        defineContract({
          models: { Post: PostReferring, Comment: CommentStored },
        }),
      'use a value object': () =>
        defineContract({
          models: { Post: PostHoldingValue, Comment: CommentStored },
          valueObjects: { CommentValue },
        }),
    },
  },
  {
    reason: 'owned-model-has-collection',
    refused: () => defineContract({ models: { Post, Comment: CommentBoth } }),
    waysOut: {
      'remove the collection, when the owner embeds it': () =>
        defineContract({
          models: { Post, Comment: CommentOwned },
        }),
      'remove the owner, when it does not': () =>
        defineContract({
          models: { Post: PostAlone, Comment: CommentStored },
        }),
      'remove the owner, when it refers to it': () =>
        defineContract({
          models: { Post: PostReferring, Comment: CommentStored },
        }),
    },
  },
  {
    reason: 'reference-to-model-without-collection',
    refused: () => defineContract({ models: { Post: PostReferring, Comment: CommentOwned } }),
    waysOut: {
      'remove the relation': () =>
        defineContract({ models: { Post: PostAlone, Comment: CommentOwned } }),
      'store the model in a collection': () =>
        defineContract({
          models: { Post: PostReferring, Comment: CommentStored },
        }),
    },
  },
  {
    reason: 'reference-to-model-without-collection',
    refused: () => defineContract({ models: { Post: PostReferring, Comment: CommentUnowned } }),
    waysOut: {
      'remove the relation': () =>
        defineContract({ models: { Post: PostAlone, Comment: CommentUnowned } }),
      'store the model in the collection of its name': () =>
        defineContract({ models: { Post: PostReferring, Comment: CommentUnderItsName } }),
    },
  },
  {
    reason: 'root-without-collection',
    refused: () =>
      defineContract({}, () => ({
        models: { Comment: CommentUnowned },
        roots: { comments: 'Comment' },
      })),
    waysOut: {
      'remove the root': () => defineContract({ models: { Comment: CommentUnowned } }),
      'store the model in the collection of its name': () =>
        defineContract({}, () => ({
          models: { Comment: CommentUnderItsName },
          roots: { comments: 'Comment' },
        })),
    },
  },
  {
    reason: 'reference-to-model-without-collection',
    refused: () =>
      defineContract({
        models: { Task: OwnedTask, Bug: BugOfOwnedTask, Release: ReleaseReferring },
      }),
    waysOut: {
      'remove the relation to the variant': () =>
        defineContract({ models: { Task: OwnedTask, Bug: BugOfOwnedTask, Release } }),
      'store the base in a collection': () =>
        defineContract({ models: { Task, Note, Bug: BugOfOwnedTask, Release: ReleaseReferring } }),
    },
  },
  {
    reason: 'embedded-model-has-collection',
    refused: () => defineContract({ models: { Node: NodeEmbedding } }),
    waysOut: {
      'give the relation { from, to } to its own model': () =>
        defineContract({ models: { Node: NodeReferring } }),
      'use a value object that contains itself': () =>
        defineContract({ models: { Node: NodeHoldingValue }, valueObjects: { Child } }),
    },
  },
  {
    reason: 'embedded-model-contains-itself',
    refused: () => defineContract({ models: { Site, Menu: MenuEmbedding } }),
    waysOut: {
      'use a value object': () =>
        defineContract({ models: { Site, Menu: MenuHoldingValue }, valueObjects: { Child } }),
    },
  },
  {
    reason: 'embedded-model-is-variant',
    refused: () =>
      defineContract({ models: { Task, Note, Bug, Release: releaseEmbedding('Bug') } }),
    waysOut: {
      'use a value object': () =>
        defineContract({
          models: { Task, Note, Bug, Release: ReleaseHoldingValue },
          valueObjects: { BugValue },
        }),
    },
  },
  {
    reason: 'embedded-model-has-variants',
    refused: () =>
      defineContract({
        models: { Task: OwnedTask, Bug: BugOfOwnedTask, Release: releaseEmbedding('Task') },
      }),
    waysOut: {
      'use a value object': () =>
        defineContract({
          models: { Task: OwnedTask, Bug: BugOfOwnedTask, Release: ReleaseHoldingValue },
          valueObjects: { BugValue },
        }),
    },
  },
  {
    reason: 'embed-relation-on-variant',
    refused: () => defineContract({ models: { Task, Note, Bug: BugEmbedding, Report } }),
    waysOut: {
      'use a value object field on the variant': () =>
        defineContract({
          models: { Task, Note, Bug: BugHoldingValue },
          valueObjects: { ReportValue },
        }),
    },
  },
  {
    reason: 'owner-on-variant',
    refused: () => defineContract({ models: { Task, Note, Bug: BugOwned, Release } }),
    waysOut: { 'remove the owner': () => defineContract({ models: { Task, Note, Bug, Release } }) },
  },
];

describe.each(cases)('the refusal $reason', ({ reason, refused, waysOut }) => {
  it('is raised', () => {
    expect(refused).toThrow(expect.objectContaining({ meta: expect.objectContaining({ reason }) }));
  });

  it.each(Object.entries(waysOut))('has a way out that emit accepts: %s', (_label, build) => {
    expect(() => emitted(build())).not.toThrow();
  });
});

it('changes nothing in the storage 8.0.1 wrote but the list of documents when only the missing owner is added', () => {
  const stored = JSON.parse(
    readFileSync(
      new URL(
        './stored-embedded-models/8.0.1/embedded-without-owner/contract.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const Comment = model('Comment', { owner: 'Post', fields: { text } });
  const collectionsWithoutShapes = ({ storage }: MongoContract) =>
    Object.values(JSON.parse(JSON.stringify(storage.namespaces)))
      .flatMap((namespace) => Object.entries(Object(namespace).entries.collection))
      .map(([name, collection]) => [name, { ...Object(collection), documentShapes: undefined }]);
  expect(collectionsWithoutShapes(emitted(defineContract({ models: { Post, Comment } })))).toEqual(
    collectionsWithoutShapes(stored),
  );
});
