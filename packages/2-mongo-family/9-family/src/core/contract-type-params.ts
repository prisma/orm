import { ContractValidationError } from '@internal/contract/contract-validation-error';
import {
  type ContractFieldType,
  type JsonValue,
  type ScalarFieldType,
  valueObjectsWithCoordinates,
} from '@internal/contract/types';
import type { DataTypeSupport } from '@internal/framework-components/authoring';
import { type TypeLookups, validateCodecTypeParams } from '@internal/framework-components/codec';
import type { MongoContract, MongoDocumentFields } from '@internal/mongo-contract';
import { codecTypeParamsProblem } from '@internal/mongo-contract/data-type';
import {
  documentFieldSetsOf,
  documentShapesWithin,
  type PlacedDocumentShape,
} from '@internal/mongo-contract/document-shape-walk';
import { blindCast } from '@internal/utils/casts';
import { isStructuredError } from '@internal/utils/structured-error';

interface CollectionDocumentShape extends PlacedDocumentShape {
  /** Where the shape is in the contract, such as `storage.namespaces.unbound.entries.collection.posts.documentShapes[0]`. */
  readonly location: string;
}

function pathText(path: PlacedDocumentShape['path']): string {
  return path.map((key) => (typeof key === 'number' ? `[${key}]` : `.${key}`)).join('');
}

function collectionDocumentShapesIn(contract: MongoContract): readonly CollectionDocumentShape[] {
  return Object.entries(contract.storage.namespaces).flatMap(([namespaceId, namespace]) =>
    Object.entries(namespace.entries.collection ?? {}).flatMap(([name, { documentShapes = [] }]) =>
      documentShapesWithin(documentShapes).map((placed) => ({
        ...placed,
        location: `storage.namespaces.${namespaceId}.entries.collection.${name}.documentShapes`,
      })),
    ),
  );
}

function scalarTypesOf(
  path: string,
  type: ContractFieldType | MongoDocumentFields[string]['type'],
): readonly { readonly path: string; readonly type: ScalarFieldType }[] {
  if (type.kind === 'scalar') return [{ path, type }];
  if (type.kind === 'union') {
    return type.members.flatMap((member, index) =>
      scalarTypesOf(`${path}.members[${index}]`, member),
    );
  }
  return [];
}

function typeParamsProblem(
  codecId: string,
  typeParams: Readonly<Record<string, unknown>>,
  lookups: TypeLookups,
): string | undefined {
  const descriptor = lookups.codecLookup.descriptorFor(codecId);
  if (descriptor === undefined) return undefined;
  const dataType = lookups.dataTypeLookup.get(descriptor.dataType);
  if (dataType?.params !== undefined) {
    return codecTypeParamsProblem(codecId, typeParams, lookups)?.message;
  }
  try {
    validateCodecTypeParams(descriptor, {
      codecId,
      typeParams: blindCast<JsonValue, 'stored type parameters are JSON read from the contract'>(
        typeParams,
      ),
    });
    return undefined;
  } catch (error) {
    if (isStructuredError(error) && error.code === 'RUNTIME.TYPE_PARAMS_INVALID') {
      return error.message;
    }
    throw error;
  }
}

function fieldProblems(
  path: string,
  fields: Readonly<Record<string, Pick<MongoDocumentFields[string], 'type'>>>,
  lookups: TypeLookups,
): readonly string[] {
  return Object.entries(fields).flatMap(([fieldName, field]) =>
    scalarTypesOf(`${path}.${fieldName}.type`, field.type).flatMap(({ path, type }) => {
      if (type.typeParams === undefined) return [];
      const problem = typeParamsProblem(type.codecId, type.typeParams, lookups);
      return problem === undefined ? [] : [`${path}.typeParams: ${problem}`];
    }),
  );
}

/**
 * Refuses a contract whose model, value-object or stored document field gives its type a parameter it does not accept: the data type's parameter schema decides when it has one, as the contract builder does, and otherwise the codec's, so a type that takes no parameters refuses any. A codec the stack does not register is not checked.
 */
export function assertFieldTypeParams(contract: MongoContract, lookups: TypeLookups): void {
  const problems = [
    ...Object.entries(contract.domain.namespaces).flatMap(([namespaceId, namespace]) =>
      Object.entries(namespace.models).flatMap(([modelName, model]) =>
        fieldProblems(
          `domain.namespaces.${namespaceId}.models.${modelName}.fields`,
          model.fields,
          lookups,
        ),
      ),
    ),
    ...valueObjectsWithCoordinates(contract.storage).flatMap(({ coordinate, valueObject }) =>
      fieldProblems(
        `storage.namespaces.${coordinate.namespaceId}.entries.valueObject.${coordinate.entityName}.fields`,
        valueObject.fields,
        lookups,
      ),
    ),
    ...collectionDocumentShapesIn(contract).flatMap(({ location, ...placed }) =>
      documentFieldSetsOf(placed).flatMap(({ path, fields }) =>
        fieldProblems(`${location}${pathText(path)}`, fields, lookups),
      ),
    ),
  ];
  if (problems.length > 0) {
    throw new ContractValidationError(problems.join('; '), 'domain');
  }
}

/**
 * Refuses a contract whose stored documents are told apart by a field that is not text. The contract builder refuses such a discriminator, so only a file changed by hand holds one. A codec the stack does not register is not checked.
 */
export function assertDiscriminatorsAreText(
  contract: MongoContract,
  {
    dataTypeOfCodec,
    textDataTypes = [],
  }: Pick<DataTypeSupport, 'dataTypeOfCodec' | 'textDataTypes'>,
): void {
  const problems = collectionDocumentShapesIn(contract).flatMap(
    ({ location, path, shape: { fields, discriminator } }) => {
      const type = discriminator === undefined ? undefined : fields[discriminator]?.type;
      const dataType = type?.kind === 'scalar' ? dataTypeOfCodec(type.codecId) : undefined;
      return dataType === undefined || textDataTypes.includes(dataType)
        ? []
        : [
            `${location}${pathText(path)}.discriminator: field "${discriminator}" must be text, but its data type is "${dataType}"`,
          ];
    },
  );
  if (problems.length > 0) {
    throw new ContractValidationError(problems.join('; '), 'storage');
  }
}
