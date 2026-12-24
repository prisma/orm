import { type ContractModelBase, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import {
  type CodecLookupWithDescriptors,
  createDataTypeLookup,
} from '@internal/framework-components/codec';
import { type ControlStack, createControlStack } from '@internal/framework-components/control';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { mongoFamilyDescriptor } from '../src/core/control-descriptor';
import { createMongoFamilyInstance } from '../src/core/control-instance';
import { mongoContractJson } from './mongo-contract-json-fixture';
import { stubMongoTargetDescriptor } from './test-target-descriptor';

const VECTOR_CODEC_ID = 'test/vector@1';

const vectorType = mongoDataType('test/vector', {
  read: (json) => json,
  bsonTypes: ['array'],
  params: type({ '+': 'reject', length: 'number' }),
  paramKeys: { length: 'required' },
});

const PLAIN_CODEC_ID = 'test/plain@1';

const plainType = mongoDataType('test/plain', {
  read: (json) => json,
  bsonTypes: ['string'],
});

const codecLookup: CodecLookupWithDescriptors = {
  get: () => undefined,
  renderOutputTypeFor: () => undefined,
  descriptorFor: (codecId) =>
    codecId === PLAIN_CODEC_ID
      ? {
          codecId,
          dataType: plainType.id,
          traits: [],
          paramsSchema: undefined,
          isParameterized: false,
          factory: () => () => {
            throw new Error('not used');
          },
        }
      : codecId === VECTOR_CODEC_ID
        ? {
            codecId,
            dataType: vectorType.id,
            traits: [],
            paramsSchema: undefined,
            isParameterized: true,
            factory: () => () => {
              throw new Error('not used');
            },
          }
        : undefined,
};

function familyInstance() {
  const stack = createControlStack({
    family: mongoFamilyDescriptor,
    target: stubMongoTargetDescriptor,
  });
  const withVector: ControlStack<'mongo', 'mongo'> = {
    ...stack,
    codecLookup: { ...stack.codecLookup, ...codecLookup },
    dataTypes: { ...stack.dataTypes, lookup: createDataTypeLookup([vectorType, plainType]) },
  };
  return createMongoFamilyInstance(withVector);
}

const vectorField = (typeParams: Record<string, unknown>) => ({
  type: { kind: 'scalar', codecId: VECTOR_CODEC_ID, typeParams },
  nullable: false,
  many: false,
});

function withModelField(typeParams: Record<string, unknown>) {
  return mongoContractJson({
    models: {
      Item: {
        fields: {
          _id: { type: { kind: 'scalar', codecId: 'mongo/objectId@1' }, nullable: false },
          embedding: vectorField(typeParams),
        },
        storage: {
          fields: { _id: { field: '_id' }, embedding: { field: 'embedding' } },
          collection: 'items',
        },
      } as unknown as ContractModelBase,
    },
  });
}

describe('deserializeContract checks type parameters against their data type', () => {
  const refusal = 'test/vector: zzz must be removed';

  it('accepts a model field whose parameters its data type defines', () => {
    expect(() => familyInstance().deserializeContract(withModelField({ length: 3 }))).not.toThrow();
  });

  it('refuses a model field with a parameter its data type does not define, naming the field', () => {
    expect(() =>
      familyInstance().deserializeContract(withModelField({ length: 3, zzz: 1 })),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          `domain.namespaces.${UNBOUND_NAMESPACE_ID}.models.Item.fields.embedding.type.typeParams: ${refusal}`,
        ),
      }),
    );
  });

  it('refuses a value-object field with a parameter its data type does not define', () => {
    const contract = mongoContractJson({
      storageValueObjects: {
        Point: { fields: { coordinates: vectorField({ length: 2, zzz: 1 }) } },
      },
    });
    expect(() => familyInstance().deserializeContract(contract)).toThrow(
      expect.objectContaining({
        message: expect.stringContaining(
          `storage.namespaces.${UNBOUND_NAMESPACE_ID}.entries.valueObject.Point.fields.coordinates.type.typeParams: ${refusal}`,
        ),
      }),
    );
  });

  function withPlainField(typeParams: Record<string, unknown>) {
    return mongoContractJson({
      models: {
        Item: {
          fields: {
            _id: { type: { kind: 'scalar', codecId: 'mongo/objectId@1' }, nullable: false },
            name: {
              type: { kind: 'scalar', codecId: PLAIN_CODEC_ID, typeParams },
              nullable: false,
              many: false,
            },
          },
          storage: {
            fields: { _id: { field: '_id' }, name: { field: 'name' } },
            collection: 'items',
          },
        } as unknown as ContractModelBase,
      },
    });
  }

  it('refuses a parameter on a data type and codec that take none', () => {
    expect(() => familyInstance().deserializeContract(withPlainField({ zzz: 1 }))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          `models.Item.fields.name.type.typeParams: Invalid typeParams for codec '${PLAIN_CODEC_ID}'`,
        ),
      }),
    );
  });

  it('accepts empty parameters on a data type that takes none', () => {
    expect(() => familyInstance().deserializeContract(withPlainField({}))).not.toThrow();
  });
});

describe('deserializeContract checks the types in documentShapes', () => {
  const id = { nullable: false, type: { kind: 'scalar', codecId: 'mongo/objectId@1' } };
  const shapes = `storage.namespaces.${UNBOUND_NAMESPACE_ID}.entries.collection.items.documentShapes`;

  /** A contract whose "items" hold the documents of `Item`, with a variant for the value "a", and of `Bare`. */
  function withEntry(
    entry: { readonly fields: { readonly kind: object } & Record<string, object> } & Record<
      string,
      unknown
    >,
    unmapped: { readonly item?: readonly string[]; readonly variant?: readonly string[] } = {},
  ) {
    const reference = (model: string) => ({ namespace: UNBOUND_NAMESPACE_ID, model });
    const inItems = (fields: object, unmappedFields: readonly string[] = []) => ({
      collection: 'items',
      fields,
      ...(unmappedFields.length > 0 ? { unmappedFields } : {}),
    });
    return mongoContractJson({
      models: {
        Item: {
          fields: { _id: id, kind: entry.fields.kind },
          discriminator: { field: 'kind' },
          variants: { a: reference('A') },
          storage: inItems({ _id: { field: '_id' }, kind: { field: 'kind' } }, unmapped.item),
        },
        A: { fields: {}, base: reference('Item'), storage: inItems({}, unmapped.variant) },
        Bare: { fields: { _id: id }, storage: inItems({ _id: { field: '_id' } }) },
      } as unknown as Record<string, ContractModelBase>,
      storageCollections: {
        items: { kind: 'mongo-collection', documentShapes: [entry, { fields: { _id: id } }] },
      },
    });
  }

  it('refuses a parameter its type does not define, in a variant and an embedded model', () => {
    const { many: _, ...vector } = vectorField({ length: 3, zzz: 1 });
    const contract = withEntry(
      {
        fields: {
          _id: id,
          kind: { nullable: false, type: { kind: 'scalar', codecId: 'mongo/string@1' } },
          part: { nullable: true, type: { kind: 'document', fields: { inner: vector } } },
        },
        discriminator: 'kind',
        variants: { a: { fields: { own: vector } } },
      },
      { item: ['part'], variant: ['own'] },
    );
    const refusal = 'typeParams: test/vector: zzz must be removed';

    expect(() => familyInstance().deserializeContract(contract)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          [
            `${shapes}[0].variants.a.fields.own.type.${refusal}`,
            `${shapes}[0].fields.part.type.fields.inner.type.${refusal}`,
          ].join('; '),
        ),
      }),
    );
  });

  it('refuses a discriminator that is not text', () => {
    const stack = createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
    });
    const family = createMongoFamilyInstance({
      ...stack,
      codecLookup: { ...stack.codecLookup, ...codecLookup },
      dataTypes: {
        ...stack.dataTypes,
        lookup: createDataTypeLookup([vectorType, plainType]),
        dataTypeOfCodec: (codecId) => codecLookup.descriptorFor(codecId)?.dataType,
        textDataTypes: [plainType.id],
      },
    });
    const { many: _, ...vector } = vectorField({ length: 3 });
    const text = { nullable: false, type: { kind: 'scalar', codecId: PLAIN_CODEC_ID } };
    const toldApartBy = (kind: object) =>
      withEntry({
        fields: { _id: id, kind },
        discriminator: 'kind',
        variants: { a: { fields: {} } },
      });

    expect(() => family.deserializeContract(toldApartBy(text))).not.toThrow();
    expect(() => family.deserializeContract(toldApartBy(vector))).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          `${shapes}[0].discriminator: field "kind" must be text, but its data type is "test/vector"`,
        ),
      }),
    );
  });
});
