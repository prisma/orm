import type { CrossReference, ProfileHashBase, StorageHashBase } from '@internal/contract/types';
import type {
  MongoCollection,
  MongoContractWithTypeMaps,
  MongoTypeMaps,
} from '@internal/mongo-contract';
import { expectTypeOf, test } from 'vitest';
import type { CreateInput, VariantCreateInput } from '../src/types';

type Codecs = {
  readonly 'mongo/objectId@1': { readonly input: string; readonly output: string };
  readonly 'mongo/int32@1': { readonly input: number; readonly output: number };
  readonly 'mongo/string@1': { readonly input: string; readonly output: string };
  readonly 'mongo/date@1': { readonly input: Date | string; readonly output: Date };
};

type Field<CodecId extends keyof Codecs> = {
  readonly nullable: false;
  readonly type: { readonly kind: 'scalar'; readonly codecId: CodecId };
};

type StoredAs<Name extends string> = { readonly field: Name };

type ModelRef<Name extends string> = CrossReference & { readonly model: Name };

type IdModel<IdCodec extends keyof Codecs, Collection extends string> = {
  readonly fields: { readonly id: Field<IdCodec>; readonly label: Field<'mongo/string@1'> };
  readonly relations: Record<string, never>;
  readonly storage: {
    readonly collection: Collection;
    readonly fields: { readonly id: StoredAs<'_id'>; readonly label: StoredAs<'label'> };
  };
};

type BaseModel<IdCodec extends keyof Codecs, Collection extends string, Variant extends string> = {
  readonly fields: { readonly id: Field<IdCodec>; readonly kind: Field<'mongo/string@1'> };
  readonly relations: Record<string, never>;
  readonly storage: {
    readonly collection: Collection;
    readonly fields: { readonly id: StoredAs<'_id'>; readonly kind: StoredAs<'kind'> };
  };
  readonly discriminator: { readonly field: 'kind' };
  readonly variants: { readonly v: ModelRef<Variant> };
};

type VariantModel<Collection extends string, Base extends string> = {
  readonly fields: { readonly size: Field<'mongo/int32@1'> };
  readonly relations: Record<string, never>;
  readonly storage: {
    readonly collection: Collection;
    readonly fields: { readonly size: StoredAs<'size'> };
  };
  readonly base: ModelRef<Base>;
};

type Models = {
  readonly Filled: IdModel<'mongo/objectId@1', 'filled'>;
  readonly Unfilled: IdModel<'mongo/int32@1', 'unfilled'>;
  readonly Generated: IdModel<'mongo/date@1', 'generated'>;
  readonly NoId: {
    readonly fields: { readonly label: Field<'mongo/string@1'> };
    readonly relations: Record<string, never>;
    readonly storage: {
      readonly collection: 'no_id';
      readonly fields: { readonly label: StoredAs<'label'> };
    };
  };
  readonly FilledBase: BaseModel<'mongo/objectId@1', 'filled_bases', 'FilledVariant'>;
  readonly FilledVariant: VariantModel<'filled_bases', 'FilledBase'>;
  readonly UnfilledBase: BaseModel<'mongo/int32@1', 'unfilled_bases', 'UnfilledVariant'>;
  readonly UnfilledVariant: VariantModel<'unfilled_bases', 'UnfilledBase'>;
  readonly GeneratedBase: BaseModel<'mongo/date@1', 'generated_bases', 'GeneratedVariant'>;
  readonly GeneratedVariant: VariantModel<'generated_bases', 'GeneratedBase'>;
  readonly RestatedBase: Omit<
    BaseModel<'mongo/date@1', 'restated_bases', 'RestatedVariant'>,
    'variants'
  > & {
    readonly variants: {
      readonly restated: ModelRef<'RestatedVariant'>;
      readonly plain: ModelRef<'PlainVariant'>;
    };
  };
  readonly RestatedVariant: IdModel<'mongo/date@1', 'restated_bases'> & {
    readonly base: ModelRef<'RestatedBase'>;
  };
  readonly PlainVariant: VariantModel<'restated_bases', 'RestatedBase'>;
  readonly KeyedByKind: {
    readonly fields: { readonly kind: Field<'mongo/string@1'> };
    readonly relations: Record<string, never>;
    readonly storage: {
      readonly collection: 'keyed_by_kind';
      readonly fields: { readonly kind: StoredAs<'_id'> };
    };
    readonly discriminator: { readonly field: 'kind' };
    readonly variants: { readonly v: ModelRef<'KeyedByKindVariant'> };
  };
  readonly KeyedByKindVariant: VariantModel<'keyed_by_kind', 'KeyedByKind'>;
};

type FieldTypes<Side extends 'input' | 'output'> = {
  readonly unbound: {
    readonly [M in keyof Models]: {
      readonly [F in keyof Models[M]['fields']]: Models[M]['fields'][F] extends Field<infer Id>
        ? Codecs[Id][Side]
        : never;
    };
  };
};

type GeneratedId<Entry extends string> = {
  readonly ref: { readonly namespace: 'unbound'; readonly entry: Entry; readonly field: '_id' };
  readonly onCreate: { readonly kind: 'generator'; readonly id: 'timestampNow' };
};

type Contract = MongoContractWithTypeMaps<
  {
    readonly target: 'mongo';
    readonly targetFamily: 'mongo';
    readonly profileHash: ProfileHashBase<'test'>;
    readonly requiredCapabilities: readonly never[];
    readonly extensions: Record<string, never>;
    readonly meta: Record<string, never>;
    readonly roots: Record<string, never>;
    readonly domain: { readonly namespaces: { readonly unbound: { readonly models: Models } } };
    readonly storage: {
      readonly storageHash: StorageHashBase<'document-ids'>;
      readonly namespaces: {
        readonly unbound: {
          readonly id: 'unbound';
          readonly kind: 'mongo-namespace';
          readonly entries: { readonly collection: Record<string, MongoCollection> };
        };
      };
    };
    readonly execution: {
      readonly executionHash: never;
      readonly mutations: {
        readonly defaults: readonly [GeneratedId<'generated'>, GeneratedId<'generated_bases'>];
      };
    };
  },
  MongoTypeMaps<Codecs, FieldTypes<'output'>, FieldTypes<'input'>>
>;

type Flat<T> = { [K in keyof T]: T[K] };

test('an id MongoDB fills or the contract generates may be left out of a create', () => {
  expectTypeOf<Flat<CreateInput<Contract, 'Filled'>>>().toEqualTypeOf<{
    label: string;
    id?: string;
  }>();
  expectTypeOf<Flat<CreateInput<Contract, 'Generated'>>>().toEqualTypeOf<{
    label: string;
    id?: Date | string;
  }>();
  expectTypeOf<Flat<CreateInput<Contract, 'NoId'>>>().toEqualTypeOf<{ label: string }>();
});

test('an id nothing fills is required in a create', () => {
  expectTypeOf<Flat<CreateInput<Contract, 'Unfilled'>>>().toEqualTypeOf<{
    id: number;
    label: string;
  }>();
});

test('the same holds for a variant, whose id has the input type of its codec', () => {
  expectTypeOf<Flat<VariantCreateInput<Contract, 'FilledBase', 'v'>>>().toEqualTypeOf<{
    size: number;
    id?: string;
  }>();
  expectTypeOf<Flat<VariantCreateInput<Contract, 'GeneratedBase', 'v'>>>().toEqualTypeOf<{
    size: number;
    id?: Date | string;
  }>();
  expectTypeOf<Flat<VariantCreateInput<Contract, 'UnfilledBase', 'v'>>>().toEqualTypeOf<{
    size: number;
    id: number;
  }>();
});

test('a variant that restates the id of its base takes the id of the base', () => {
  expectTypeOf<Flat<VariantCreateInput<Contract, 'RestatedBase', 'restated'>>>().toEqualTypeOf<{
    label: string;
    id: Date | string;
  }>();
});

test('an id that is the discriminator is filled by the variant, and required on the base', () => {
  expectTypeOf<Flat<VariantCreateInput<Contract, 'KeyedByKind', 'v'>>>().toEqualTypeOf<{
    size: number;
  }>();
  expectTypeOf<Flat<CreateInput<Contract, 'KeyedByKind'>>>().toEqualTypeOf<{ kind: string }>();
});

test('a union of variants requires the id of their base', () => {
  type Input = VariantCreateInput<Contract, 'RestatedBase', 'restated' | 'plain'>;
  expectTypeOf<Input['id']>().toEqualTypeOf<Date | string>();
  expectTypeOf<Record<never, never>>().not.toExtend<Pick<Input, 'id'>>();
});
