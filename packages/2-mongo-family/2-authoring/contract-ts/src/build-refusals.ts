import type {
  AuthoringWarning,
  DiscriminatorFieldRefusal,
  DiscriminatorVariantRefusal,
  EnumMemberProblem,
} from '@internal/framework-components/authoring';
import type { DataTypeParamsProblem } from '@internal/framework-components/codec';
import type { GeneratorPhase } from '@internal/framework-components/components';
import type { FieldOwner, MongoContractRefusal } from '@internal/mongo-contract';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';

/** The part of a definition a refusal is about, by names and positions the definition carries. */
export type RefusalKey =
  | { readonly kind: 'model'; readonly model: string }
  | { readonly kind: 'valueObject'; readonly valueObject: string }
  | { readonly kind: 'field'; readonly owner: FieldOwner; readonly field: string }
  | { readonly kind: 'enum'; readonly enumName: string }
  | { readonly kind: 'enumMember'; readonly enumName: string; readonly member: string }
  /** `position` counts the model's own indexes, in the order the definition lists them. */
  | { readonly kind: 'index'; readonly model: string; readonly position: number }
  | { readonly kind: 'relation'; readonly model: string; readonly relation: string }
  /** The base model's discriminator. */
  | { readonly kind: 'discriminator'; readonly model: string }
  /** The variant's base and its discriminator value. */
  | { readonly kind: 'base'; readonly variant: string }
  /** The collection settings of the model that declares them. */
  | { readonly kind: 'collectionSettings'; readonly model: string };

export type ModelKey = Extract<RefusalKey, { readonly kind: 'model' }>;
export type ValueObjectKey = Extract<RefusalKey, { readonly kind: 'valueObject' }>;
export type FieldKey = Extract<RefusalKey, { readonly kind: 'field' }>;
export type EnumKey = Extract<RefusalKey, { readonly kind: 'enum' }>;
export type IndexKey = Extract<RefusalKey, { readonly kind: 'index' }>;
export type RelationKey = Extract<RefusalKey, { readonly kind: 'relation' }>;
export type DiscriminatorKey = Extract<RefusalKey, { readonly kind: 'discriminator' }>;
export type BaseKey = Extract<RefusalKey, { readonly kind: 'base' }>;
export type CollectionSettingsKey = Extract<RefusalKey, { readonly kind: 'collectionSettings' }>;

/** What a variant's restatement of a base field changes, which the collection's validator, written from the base, would refuse. */
export type RestatedFieldDifference = NonExhaustive<'storedName' | 'type' | 'nullable' | 'many'>;

/** What a definition names with a name that cannot be an object's own key. */
export type UnsupportedNameSubject = NonExhaustive<
  | 'model'
  | 'valueObject'
  | 'enum'
  | 'collection'
  | 'root'
  | 'field'
  | 'valueObjectField'
  | 'relation'
>;

export type CollectionSetting = NonExhaustive<'indexes' | 'collectionOptions' | 'controlPolicy'>;

export type IndexShapeRule = NonExhaustive<
  | 'unique-wildcard'
  | 'wildcard-with-type'
  | 'hashed-several-fields'
  | 'ttl-with-wildcard'
  | 'projection-without-wildcard'
  | 'collation-without-locale'
  | 'text-or-2d-with-collation'
  | 'second-text-index'
  /** On the field stored as `_id` and nothing else, where MongoDB creates no such index. */
  | 'document-id'
>;

/** Why a path cannot go on after one of its parts: it is `notEmbedded`, a plain value, it can hold `anyValue`, as `Json` and `Bson` fields do, or it is a relation to a model stored in an `otherCollection`. `wildcardFits` says whether the index could have a wildcard key over the part instead. */
export type IndexPathObstacle = NonExhaustive<
  | { readonly kind: 'notEmbedded' }
  | { readonly kind: 'anyValue'; readonly wildcardFits: boolean }
  | { readonly kind: 'otherCollection'; readonly model: string },
  'kind'
>;

/** Why a part of a path may have no value: it is optional, it is a list, which may be empty, it is a list with nullable elements, or it is an embedded model, which a contract cannot say is required. */
export type MissingValueCause = NonExhaustive<
  'optional' | 'list' | 'nullableElements' | 'embeddedModel'
>;

/** A part of an index path, by its schema path: the field itself, or the `elements` of the list it holds. */
export interface PartToMakeRequired {
  readonly path: string;
  readonly elements: boolean;
}

/** Why the builder refuses part of a definition, keyed by the part. Each source words the refusal itself. */
export type BuildRefusal = NonExhaustive<
  | { readonly kind: 'duplicateModel'; readonly key: ModelKey }
  | { readonly kind: 'duplicateValueObject'; readonly key: ValueObjectKey }
  | {
      readonly kind: 'storedNameUnsupported';
      readonly key: FieldKey | RelationKey;
      readonly reason: string;
    }
  | {
      readonly kind: 'nameUnsupported';
      readonly key:
        | ModelKey
        | ValueObjectKey
        | EnumKey
        | CollectionSettingsKey
        | FieldKey
        | RelationKey;
      readonly subject: UnsupportedNameSubject;
      readonly name: string;
    }
  | {
      readonly kind: 'storedNameDuplicate';
      readonly key: FieldKey;
      readonly storedName: string;
      readonly firstField: string;
    }
  | {
      readonly kind: 'storedNameSharedWithBase';
      readonly key: FieldKey;
      readonly storedName: string;
      readonly baseModel: string;
      readonly baseField: string;
    }
  | {
      readonly kind: 'restatedBaseFieldDiffers';
      readonly key: FieldKey;
      readonly baseModel: string;
      readonly differences: readonly RestatedFieldDifference[];
    }
  /** A variant's own field stored as `_id`, which its base does not declare. */
  | { readonly kind: 'documentIdOnVariant'; readonly key: FieldKey; readonly baseModel: string }
  | { readonly kind: 'valueObjectFieldStoredName'; readonly key: FieldKey }
  | {
      readonly kind: 'relationLocalFieldUnknown';
      readonly key: RelationKey;
      readonly fieldName: string;
    }
  | {
      readonly kind: 'relationNullability';
      readonly key: RelationKey;
      readonly ownsForeignKey: boolean;
      readonly contradiction: 'declared-optional' | 'declared-required';
    }
  | {
      readonly kind: 'ownedModelHasCollection';
      readonly key: ModelKey;
      readonly owner: string;
      readonly collection: string;
    }
  | {
      readonly kind: 'ownerOnVariant';
      readonly key: ModelKey;
      readonly owner: string;
      readonly baseModel: string;
    }
  /** A root that names a model no collection holds. For a variant, `owner` is its base's. */
  | {
      readonly kind: 'rootWithoutCollection';
      readonly key: ModelKey;
      readonly root: string;
      readonly baseModel: string | undefined;
      readonly owner: string | undefined;
    }
  /** A relation with join fields to a model no collection holds. For a variant, `owner` is its base's. */
  | {
      readonly kind: 'referenceToModelWithoutCollection';
      readonly key: RelationKey;
      readonly targetModel: string;
      readonly baseModel: string | undefined;
      readonly owner: string | undefined;
    }
  /** An embed relation to a model whose owner is another model, or that names none. */
  | {
      readonly kind: 'embeddedModelNotOwned';
      readonly key: RelationKey;
      readonly embeddedModel: string;
      readonly owner: string | undefined;
    }
  | {
      readonly kind: 'embeddedModelHasCollection';
      readonly key: RelationKey;
      readonly embeddedModel: string;
      readonly collection: string;
    }
  /** An embed relation to the model that declares it, or to one whose documents already hold that model, when no collection holds the target. */
  | {
      readonly kind: 'embeddedModelContainsItself';
      readonly key: RelationKey;
      readonly embeddedModel: string;
    }
  | {
      readonly kind: 'embeddedModelIsVariant';
      readonly key: RelationKey;
      readonly embeddedModel: string;
      readonly baseModel: string;
    }
  /** An embed relation of a variant: the ORM reads and writes only the embedded models of the base. */
  | {
      readonly kind: 'embedRelationOnVariant';
      readonly key: RelationKey;
      readonly embeddedModel: string;
      readonly baseModel: string;
    }
  | {
      readonly kind: 'collectionSettingWithoutCollection';
      readonly key: CollectionSettingsKey;
      readonly setting: CollectionSetting;
    }
  | {
      readonly kind: 'collectionSettingTwice';
      readonly key: CollectionSettingsKey;
      readonly setting: Exclude<CollectionSetting, 'indexes'>;
      readonly collection: string;
    }
  | {
      readonly kind: 'variantCollectionDiffers';
      readonly key: CollectionSettingsKey;
      readonly collection: string;
      readonly baseModel: string;
      readonly baseCollection: string;
    }
  | {
      readonly kind: 'indexFieldUnknown';
      readonly key: IndexKey;
      /** The path as the source wrote it, such as `address.town`. */
      readonly path: string;
      /** The model or value object in which `fieldName` was looked up and not found. */
      readonly owner: FieldOwner;
      readonly fieldName: string;
      readonly signature: string;
    }
  | {
      readonly kind: 'indexPathBlocked';
      readonly key: IndexKey;
      readonly path: string;
      /** The path up to and including the part that is no embedded document. */
      readonly partPath: string;
      readonly obstacle: IndexPathObstacle;
      readonly signature: string;
    }
  /** A unique index on a path that may have no value in some documents. */
  | {
      readonly kind: 'uniquePathMayLackValue';
      readonly key: IndexKey;
      readonly path: string;
      /** The keys of the index that may have no value, ordinary fields included, as MongoDB stores them, which is how a filter names them. */
      readonly storedPaths: readonly string[];
      /** The path up to and including the part that `cause` describes. */
      readonly partPath: string;
      readonly cause: MissingValueCause;
      /** The parts that all have to be made required before `leaveOutWith` helps, because one element of a list could have a value and another none. */
      readonly makeRequired: readonly PartToMakeRequired[];
      /** The option that leaves out the documents without a value. Undefined if none can. */
      readonly leaveOutWith: NonExhaustive<'sparse' | 'filter'> | undefined;
      /** The whole filter, by stored paths, if every path it needs holds text. */
      readonly textFilter: Readonly<Record<string, { readonly $gte: string }>> | undefined;
      readonly signature: string;
    }
  | {
      readonly kind: 'indexShape';
      readonly key: IndexKey;
      readonly rule: IndexShapeRule;
      readonly signature: string;
    }
  | {
      readonly kind: 'indexScopeConflict';
      readonly key: IndexKey;
      readonly reason: string;
      readonly signature: string;
    }
  | {
      readonly kind: 'indexDuplicate';
      readonly key: IndexKey;
      readonly collection: string;
      readonly firstModel: string;
      readonly firstPosition: number;
      readonly firstSignature: string;
      readonly signature: string;
      /** Whether exactly one of the two names no collation. They are equal because it gets the one the other names: the collection's default, or `simple` when the collection has none. */
      readonly equalByDefaultCollation: boolean;
    }
  /** Two indexes of one collection with one name, written or given by `nameIndexes`. */
  | {
      readonly kind: 'indexNameDuplicate';
      readonly key: IndexKey;
      readonly collection: string;
      readonly name: string;
      readonly firstModel: string;
      readonly firstPosition: number;
    }
  | { readonly kind: 'generatedOnValueObject'; readonly key: FieldKey }
  | {
      readonly kind: 'generatorUnknown';
      readonly key: FieldKey;
      readonly phase: GeneratorPhase;
      readonly functionName: string;
      readonly codecId: string | undefined;
    }
  | {
      readonly kind: 'generatorNotApplicable';
      readonly key: FieldKey;
      readonly phase: GeneratorPhase;
      readonly functionName: string;
      readonly codecId: string | undefined;
      /** The generator's own reason, when it refuses the field rather than not applying to its codec. */
      readonly message: string | undefined;
    }
  | {
      readonly kind: 'generatorPhaseSetTwice';
      readonly key: FieldKey;
      readonly phase: GeneratorPhase;
    }
  | { readonly kind: 'generatedList'; readonly key: FieldKey }
  | {
      readonly kind: 'generatedOnVariant';
      readonly key: FieldKey;
      readonly baseModel: string;
      readonly collection: string | undefined;
    }
  | { readonly kind: 'generatedWithoutCollection'; readonly key: FieldKey }
  /** A field stored as `_id` that generates a value on update. */
  | { readonly kind: 'documentIdGeneratedOnUpdate'; readonly key: FieldKey }
  | {
      readonly kind: 'generatedConflict';
      readonly key: FieldKey;
      readonly otherModel: string;
      readonly otherField: string;
      readonly collection: string;
    }
  | {
      readonly kind: 'typeParamsInvalid';
      readonly key: FieldKey;
      readonly problem: DataTypeParamsProblem;
    }
  | { readonly kind: 'enumKeyMismatch'; readonly key: EnumKey; readonly enumName: string }
  | {
      readonly kind: 'enumMemberProblem';
      readonly key: EnumKey | Extract<RefusalKey, { readonly kind: 'enumMember' }>;
      readonly enumName: string;
      readonly codecId: string;
      readonly problem: EnumMemberProblem;
    }
  | { readonly kind: 'enumUnknown'; readonly key: FieldKey; readonly enumName: string }
  | {
      readonly kind: 'discriminatorValueDuplicate';
      readonly key: BaseKey;
      readonly baseModel: string;
      readonly value: string;
      readonly firstVariant: string;
    }
  | {
      readonly kind: 'discriminatorFieldUnknown';
      readonly key: DiscriminatorKey;
      readonly fieldName: string;
    }
  | {
      readonly kind: 'discriminatorField';
      readonly key: DiscriminatorKey;
      readonly fieldName: string;
      readonly refusal: DiscriminatorFieldRefusal;
    }
  | {
      readonly kind: 'discriminatorValue';
      readonly key: BaseKey;
      readonly baseModel: string;
      readonly fieldName: string;
      readonly enumName: string | undefined;
      readonly refusal: DiscriminatorVariantRefusal<string>;
    }
  | { readonly kind: 'discriminatorAndBase'; readonly key: DiscriminatorKey }
  | { readonly kind: 'discriminatorWithoutVariants'; readonly key: DiscriminatorKey }
  | {
      readonly kind: 'listedVariantMissing';
      readonly key: DiscriminatorKey;
      readonly variant: string;
    }
  | { readonly kind: 'baseWithoutDiscriminator'; readonly key: BaseKey; readonly baseModel: string }
  | { readonly kind: 'baseUnknown'; readonly key: BaseKey; readonly baseModel: string }
  | { readonly kind: 'variantWithoutValue'; readonly key: BaseKey; readonly baseModel: string }
  | {
      readonly kind: 'validator';
      readonly key: RefusalKey | undefined;
      readonly refusal: MongoContractRefusal;
    },
  'kind'
>;

/** Something the builder accepts but the author probably did not mean, or a warning the source collected. */
export type BuildWarning = { readonly kind: 'source'; readonly warning: AuthoringWarning };

export function modelFieldKey(model: string, field: string): FieldKey {
  return { kind: 'field', owner: { kind: 'model', name: model }, field };
}

export function valueObjectFieldKey(valueObject: string, field: string): FieldKey {
  return { kind: 'field', owner: { kind: 'valueObject', name: valueObject }, field };
}

/** The key of a validator refusal: the part of the definition its subject names. */
export function validatorRefusalKey(refusal: MongoContractRefusal): RefusalKey | undefined {
  switch (refusal.kind) {
    case 'embeddedModelHasVariants':
      return { kind: 'relation', model: refusal.modelName, relation: refusal.relationName };
    case 'enumBsonType':
    case 'enumNotListable':
      return { kind: 'enum', enumName: refusal.enumName };
    case 'enumMemberNotListable':
      return { kind: 'enumMember', enumName: refusal.enumName, member: refusal.member };
    case 'fieldBsonType':
      return { kind: 'field', owner: refusal.owner, field: refusal.fieldName };
    case 'documentId':
      return modelFieldKey(refusal.modelName, refusal.fieldName);
    default:
      refusal.kind satisfies FutureCase;
      return undefined;
  }
}
