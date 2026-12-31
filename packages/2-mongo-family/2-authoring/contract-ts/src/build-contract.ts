import { buildExecutionSection, computeProfileHash } from '@internal/contract/hashing';
import type { DataTypeSupport } from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors, TypeLookups } from '@internal/framework-components/codec';
import { assembleGeneratorFunctions } from '@internal/framework-components/components';
import {
  buildMongoStorage,
  deriveCollectionValidators,
  fieldBsonTypeRefusalOf,
  type MongoContract,
  type MongoContractRefusal,
  mongoContractRefusalsOf,
  mongoValueSetsOf,
  storedValueObjectsOf,
} from '@internal/mongo-contract';
import { documentShapesWithUnmappedFieldsOf } from '@internal/mongo-contract/stored-names';
import { assertDefined } from '@internal/utils/assertions';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { buildCollections } from './build-collections';
import { buildEnums } from './build-enums';
import {
  buildExecutionDefaults,
  checkValueObjectExecutionDefaults,
} from './build-execution-defaults';
import { checkFields } from './build-fields';
import { checkModelOwnership } from './build-model-ownership';
import {
  buildModels,
  buildRoots,
  buildUnmappedFields,
  buildValueObjects,
  refuseUnsupportedNames,
} from './build-models';
import { decidePolymorphism, inheritVariantCollections } from './build-polymorphism';
import { type BuildRefusal, type BuildWarning, validatorRefusalKey } from './build-refusals';
import type { ContractDefinition } from './contract-definition';
import { ownEntry } from './own-keys';

/** Whether a refusal is about listing an enum in a collection validator, which matters only when collections get validators. */
function isAboutEnumListing(refusal: MongoContractRefusal): boolean {
  return (
    refusal.kind === 'enumBsonType' ||
    refusal.kind === 'enumNotListable' ||
    refusal.kind === 'enumMemberNotListable'
  );
}

/** A contract the builder built, with the warnings to report about it. */
export interface BuiltContract {
  readonly contract: MongoContract;
  readonly warnings: readonly BuildWarning[];
}

/** Why the builder refused a definition, with the warnings to report about it all the same. */
export interface BuildFailure {
  readonly refusals: readonly BuildRefusal[];
  readonly warnings: readonly BuildWarning[];
}

/**
 * Builds a MongoDB contract from its plain-data definition, with the stack's codecs and data types. Every MongoDB family rule is checked here, and each refusal comes back as data keyed by the part of the definition it is about, for the source to report in its own terms.
 */
export function buildMongoContractFromDefinition(
  definition: ContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypes: DataTypeSupport,
): Result<BuiltContract, BuildFailure> {
  const refusals: BuildRefusal[] = [];
  const warnings: BuildWarning[] = (definition.warnings ?? []).map((warning) => ({
    kind: 'source',
    warning,
  }));
  const namespaceId = definition.target.defaultNamespaceId;
  const lookups: TypeLookups = { codecLookup, dataTypeLookup: dataTypes.lookup };
  const components = [definition.target, ...Object.values(definition.extensions ?? {})];
  const generatorFunctions = assembleGeneratorFunctions(components);

  refuseUnsupportedNames(definition, refusals);
  const models = inheritVariantCollections(definition.models, refusals);
  const builtEnums = buildEnums(definition, codecLookup, refusals);
  const variantValues = decidePolymorphism({
    models,
    enums: builtEnums,
    codecLookup,
    dataTypes,
    refusals,
  });
  checkModelOwnership({ ...definition, models }, refusals);
  const builtModels = buildModels({ models, variantValues, namespaceId, refusals });
  const unmappedFields = buildUnmappedFields({
    models,
    writesCollectionValidators: definition.writesCollectionValidators,
    namespaceId,
    refusals,
  });
  const builtValueObjects = buildValueObjects(definition.valueObjects, namespaceId, refusals);
  checkFields({
    models,
    valueObjects: definition.valueObjects,
    declaredEnums: new Set(Object.keys(definition.enums ?? {})),
    lookups,
    refusals,
    warnings,
  });
  const collections = buildCollections({ models, variantValues, refusals });
  checkValueObjectExecutionDefaults(definition.valueObjects, refusals);
  const executionDefaults = buildExecutionDefaults({
    models,
    generatorFunctions,
    namespaceId,
    refusals,
  });
  if (refusals.length > 0) return notOk({ refusals, warnings });

  const controlPolicies = {
    collections: Object.fromEntries(
      Object.entries(collections).map(([name, collection]) => [name, collection.control]),
    ),
    defaultControlPolicy: definition.defaultControlPolicy,
  };
  const unmappedFieldRefusals = Object.entries(unmappedFields).flatMap(([name, fields]) =>
    Object.entries(fields).flatMap(([fieldName, { type }]): MongoContractRefusal[] => {
      if (type.kind !== 'scalar') return [];
      const { codecId } = type;
      const refusal = fieldBsonTypeRefusalOf(codecId, lookups);
      return refusal === undefined
        ? []
        : [{ kind: 'fieldBsonType', owner: { kind: 'model', name }, fieldName, codecId, refusal }];
    }),
  );
  const validatorRefusals = mongoContractRefusalsOf({
    models: builtModels,
    valueObjects: builtValueObjects,
    enums: builtEnums,
    lookups,
    controlPolicies,
  })
    .filter((refusal) => definition.writesCollectionValidators || !isAboutEnumListing(refusal))
    .concat(unmappedFieldRefusals);
  if (validatorRefusals.length > 0) {
    return notOk({
      refusals: validatorRefusals.map((refusal) => ({
        kind: 'validator' as const,
        key: validatorRefusalKey(refusal),
        refusal,
      })),
      warnings,
    });
  }

  const storageValueSets = mongoValueSetsOf(builtEnums);
  const validators = definition.writesCollectionValidators
    ? deriveCollectionValidators({
        models: builtModels,
        lookups,
        storage: {
          namespaces: {
            [namespaceId]: { id: namespaceId, entries: { valueObject: builtValueObjects } },
          },
        },
        valueSets: storageValueSets,
        controlPolicies,
      })
    : {};
  const dataTypeOf = (codecId: string): string => {
    const descriptor = codecLookup.descriptorFor(codecId);
    assertDefined(
      descriptor,
      `Codec "${codecId}" is not registered, although a field that the builder accepted uses it`,
    );
    return descriptor.dataType;
  };
  const documentShapes = documentShapesWithUnmappedFieldsOf(
    builtModels,
    dataTypeOf,
    unmappedFields,
  );
  const storage = buildMongoStorage({
    namespaceId,
    collections: Object.fromEntries(
      Object.entries(collections).map(([name, collection]) => [
        name,
        {
          ...collection,
          documentShapes: ownEntry(documentShapes, name) ?? [],
          ...ifDefined('validator', ownEntry(validators, name)),
        },
      ]),
    ),
    valueSets: storageValueSets,
    valueObjects: storedValueObjectsOf(builtValueObjects, dataTypeOf),
  });
  // Contracts carry no capabilities when built; emit adds the stack's and writes the profile hash of the list it writes.
  const requiredCapabilities: readonly string[] = [];
  const execution = buildExecutionSection({
    defaults: executionDefaults,
  });

  return ok({
    contract: {
      target: definition.target.targetId,
      targetFamily: definition.target.familyId,
      ...ifDefined('defaultControlPolicy', definition.defaultControlPolicy),
      roots: buildRoots(definition, models, namespaceId),
      domain: {
        namespaces: {
          [namespaceId]: {
            models: builtModels,
            ...(Object.keys(builtEnums).length > 0 ? { enum: builtEnums } : {}),
          },
        },
      },
      storage,
      requiredCapabilities,
      extensions: definition.extensions ?? {},
      profileHash: computeProfileHash({
        requiredCapabilities,
      }),
      meta: {},
      ...ifDefined('execution', execution),
    },
    warnings,
  });
}
