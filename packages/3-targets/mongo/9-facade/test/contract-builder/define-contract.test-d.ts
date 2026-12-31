import mongoFamilyPack from '@internal/family-mongo/pack';
import mongoTargetPack from '@internal/target-mongo/pack';
import { expectTypeOf } from 'vitest';
import { defineContract, field, model, type } from '../../src/exports/contract-builder';
import type { MongoClient } from '../../src/runtime/mongo';

type SoleNamespaceModels<
  T extends { domain: { namespaces: Record<string, { models: unknown }> } },
> = T['domain']['namespaces'][keyof T['domain']['namespaces']]['models'];

// @ts-expect-error — family is no longer accepted; the facade pre-binds it
defineContract({ family: mongoFamilyPack, extensions: undefined });

// @ts-expect-error — target is no longer accepted; the facade pre-binds it
defineContract({ target: mongoTargetPack, extensions: undefined });

// Literal target and targetFamily are preserved on the result
const result = defineContract({});
expectTypeOf(result.target).toEqualTypeOf<'mongo'>();
expectTypeOf(result.targetFamily).toEqualTypeOf<'mongo'>();

// Model-shape inference flows through the return type (definition form)
const withModel = defineContract({
  models: {
    User: model('User', { fields: { id: field.scalar(type.ObjectId()) } }),
  },
});
expectTypeOf(withModel.target).toEqualTypeOf<'mongo'>();
expectTypeOf<SoleNamespaceModels<typeof withModel>['User']>().not.toBeNever();

// Model-shape inference flows through the return type (factory form)
const withFactory = defineContract({}, ({ model: m, field: f, type: t }) => ({
  models: {
    Post: m('Post', { fields: { id: f.scalar(t.ObjectId()) } }),
  },
}));
expectTypeOf(withFactory.target).toEqualTypeOf<'mongo'>();
expectTypeOf<SoleNamespaceModels<typeof withFactory>['Post']>().not.toBeNever();

// Int64 was renamed Int64BigInt; the convenience types have helpers
expectTypeOf(type).not.toHaveProperty('Int64');
expectTypeOf(type).toHaveProperty('Int');
expectTypeOf(type).toHaveProperty('Float');
expectTypeOf(type).toHaveProperty('Boolean');

// The keys of db.orm are the names of the root models, or the keys of roots if the contract sets it.
const Cat = model('Cat', { collection: 'animals', fields: { _id: field.scalar(type.ObjectId()) } });
const Dog = model('Dog', { collection: 'animals', fields: { _id: field.scalar(type.ObjectId()) } });
const byModel = defineContract({ models: { Cat, Dog } });
expectTypeOf<keyof MongoClient<typeof byModel>['orm']>().toEqualTypeOf<'Cat' | 'Dog'>();
const named = defineContract({}, () => ({ models: { Cat, Dog }, roots: { cats: 'Cat' } }));
expectTypeOf<keyof MongoClient<typeof named>['orm']>().toEqualTypeOf<'cats'>();
