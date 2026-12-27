import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { EnumBlockSite } from '@internal/framework-components/authoring';
import {
  describeDiscriminatorRefusal,
  enumMemberProblemDiagnostic,
} from '@internal/framework-components/authoring';
import type { MongoContractRefusal } from '@internal/mongo-contract';
import type {
  BuildRefusal,
  FieldKey,
  IndexNode,
  IndexShapeRule,
  OptionalUniquePathRefusal,
  RestatedFieldDifference,
  ValuelessPart,
} from '@internal/mongo-contract-ts/contract-builder';
import type { DiagnosticSource, FieldSymbol, PslDiagnostic, PslSpan } from '@internal/psl-parser';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { ResolvedTypeAlias } from './type-aliases';

/** Where a part of the schema is written, for a diagnostic about it. */
export interface Site {
  readonly source: DiagnosticSource;
  readonly span: PslSpan;
}

/** A field as the schema writes it: its symbol, what typed it, and the generator attributes it carries. */
export interface FieldSite {
  readonly symbol: FieldSymbol;
  readonly source: DiagnosticSource;
  readonly typeAlias?: ResolvedTypeAlias;
  readonly generatorAttributes: Partial<
    Record<'onCreate' | 'onUpdate', { readonly span: PslSpan; readonly argument: string }>
  >;
  /** The `@map` on a member of a composite type. */
  readonly map?: Site;
  readonly storedName: string;
}

/** Where an index is written, and the index as the schema writes it, such as `@@index([email]) on model "User"`. */
export interface IndexSite extends Site {
  readonly index: IndexNode;
  /** Where each path into an embedded document is written, by the path. */
  readonly pathSpans?: ReadonlyMap<string, PslSpan>;
  readonly label: string;
}

/** Where a model's polymorphism and indexes are written. */
export interface ModelSites {
  /** The model's declaration. */
  readonly declaration: Site;
  /** Each of the model's indexes, in the order the definition lists them. */
  readonly indexes: readonly IndexSite[];
  readonly discriminator?: Site & { readonly fieldName: string };
  readonly base?: Site & { readonly valueSpan: PslSpan };
}

/** Where an enum block is written. */
export interface EnumSite {
  readonly block: EnumBlockSite;
  readonly codecSpan: PslSpan;
}

export interface SchemaSites {
  readonly models: ReadonlyMap<string, ModelSites>;
  readonly fields: ReadonlyMap<string, FieldSite>;
  readonly enums: ReadonlyMap<string, EnumSite>;
  /** Each composite type's declaration, by name. */
  readonly valueObjects: ReadonlyMap<string, Site>;
}

export function fieldSiteKey(owner: string, fieldName: string): string {
  return JSON.stringify([owner, fieldName]);
}

function fieldSiteOf(sites: SchemaSites, key: FieldKey): FieldSite {
  const site = sites.fields.get(fieldSiteKey(key.owner.name, key.field));
  if (site === undefined) {
    throw new InvariantError(`A refused field "${key.owner.name}.${key.field}" has a site.`);
  }
  return site;
}

function modelSitesOf(sites: SchemaSites, model: string): ModelSites {
  const modelSites = sites.models.get(model);
  if (modelSites === undefined) throw new InvariantError(`A refused model "${model}" has sites.`);
  return modelSites;
}

function indexSiteOf(sites: SchemaSites, model: string, position: number): IndexSite {
  const site = modelSitesOf(sites, model).indexes[position];
  if (site === undefined) throw new InvariantError(`Index ${position} of "${model}" has a site.`);
  return site;
}

function at(site: Site, code: string, message: string): PslDiagnostic {
  return { code, message, ...site.source.at(site.span) };
}

function atField(field: FieldSite, code: string, message: string): PslDiagnostic {
  return { code, message, ...field.source.at(field.symbol.span) };
}

function atFieldCall(field: FieldSite, code: string, message: string): PslDiagnostic {
  return {
    code,
    message,
    ...field.source.at(field.symbol.typeConstructor?.span ?? field.symbol.span),
  };
}

function generatedListDiagnostic(field: FieldSite, label: string): PslDiagnostic {
  const perElement = 'Lists have no per-element generated values;';
  const phase = field.generatorAttributes.onCreate !== undefined ? 'onCreate' : 'onUpdate';
  const attribute = field.generatorAttributes[phase];
  if (attribute !== undefined) {
    return {
      code: 'PSL_LIST_EXECUTION_DEFAULT_UNSUPPORTED',
      message: `${label} is a list and cannot use @${phase}(${attribute.argument}). ${perElement} remove @${phase}(...).`,
      ...field.source.at(attribute.span),
    };
  }
  return atField(
    field,
    'PSL_LIST_EXECUTION_DEFAULT_UNSUPPORTED',
    `${label} is a list, and its type alias "${field.typeAlias?.name}" generates a value. ${perElement} remove "[]" or type the field without the alias.`,
  );
}

function documentIdOnUpdateDiagnostic(field: FieldSite, label: string): PslDiagnostic {
  const code = 'PSL_MONGO_ID_INVALID';
  const problem = `${label} is stored as _id and generates a value on every update, but MongoDB refuses to change an _id.`;
  const attribute = field.generatorAttributes.onUpdate;
  return attribute === undefined
    ? atField(
        field,
        code,
        `${problem} Its type alias "${field.typeAlias?.name}" sets @onUpdate; use a type that does not.`,
      )
    : {
        code,
        message: `${problem} Remove @onUpdate(${attribute.argument}).`,
        ...field.source.at(attribute.span),
      };
}

function generatedOnValueObjectDiagnostic(field: FieldSite, owner: string): PslDiagnostic {
  const fieldName = field.symbol.name;
  return atField(
    field,
    'PSL_UNSUPPORTED_FIELD_TYPE',
    `Member "${fieldName}" of composite type "${owner}" is typed by the type alias "${field.typeAlias?.name}", which generates a value; a composite type member has no generated values.`,
  );
}

function relationNullabilityDiagnostic(
  field: FieldSite,
  model: string,
  ownsForeignKey: boolean,
): PslDiagnostic {
  const fieldLabel = `Relation field "${model}.${field.symbol.name}"`;
  if (!ownsForeignKey) {
    return atField(
      field,
      'PSL_REQUIRED_ONE_TO_ONE_BACKRELATION',
      `${fieldLabel} is required, but the other model holds the relation fields, so nothing in storage guarantees the related document exists. Make it optional with "?".`,
    );
  }
  return atField(
    field,
    'PSL_RELATION_NULLABILITY_MISMATCH',
    field.symbol.optional
      ? `${fieldLabel} is optional but every field in @relation(fields: [...]) is required. Make one of those fields optional with "?" or remove "?" from "${field.symbol.name}".`
      : `${fieldLabel} is required but a field in @relation(fields: [...]) is optional. Add "?" to "${field.symbol.name}" or make those fields required.`,
  );
}

const INDEX_SHAPE_MESSAGES: Readonly<
  Record<Exclude<IndexShapeRule, 'wildcard-with-type'>, (model: string) => string>
> = {
  'unique-wildcard': () => 'Unique indexes cannot use wildcard() fields',
  'hashed-several-fields': () => 'Hashed indexes must have exactly one field',
  'hashed-list': () =>
    'A hashed index cannot be on a list, or on a field inside one: MongoDB refuses every document that holds a list there, an empty one too. Leave out `type: "hashed"`; an ordinary index covers each element.',
  'unique-hashed': () =>
    'A hashed index cannot be unique. Leave out `type: "hashed"`; an ordinary index can be unique.',
  'ttl-several-fields': () =>
    'expireAfterSeconds needs an index on exactly one field; MongoDB does not remove documents by an index on several',
  'sparse-with-filter': (model: string) =>
    `Index on model "${model}" combines \`sparse: true\` with a filter, which MongoDB does not allow. The index of a variant always has a filter, the condition of the variant. Remove \`sparse\`, and say in \`filter\` which documents the index covers.`,
  'ttl-with-wildcard': () => 'expireAfterSeconds cannot be combined with wildcard() fields',
  'projection-without-wildcard': () =>
    'include/exclude options are only valid when the index contains a wildcard() field',
  'collation-without-locale': () => 'collationLocale is required when using collation options',
  'text-or-2d-with-collation': () =>
    'MongoDB indexes text and 2d keys only with the simple collation, but this index names another collation or gets one from its collection. Set collationLocale: "simple" and remove the other collation arguments',
  'second-text-index': (model: string) =>
    `Only one @@textIndex is allowed per collection (model "${model}")`,
  'document-id': (model: string) =>
    `Model "${model}" indexes the field stored as _id alone. MongoDB has its own index on _id and creates no other. Remove this one.`,
};

function atPath(site: IndexSite, path: string, code: string, message: string): PslDiagnostic {
  return at({ source: site.source, span: site.pathSpans?.get(path) ?? site.span }, code, message);
}

function indexPathBlockedDiagnostic(
  refusal: Extract<BuildRefusal, { kind: 'indexPathBlocked' }>,
  site: IndexSite,
): PslDiagnostic {
  const { key, path, partPath, obstacle } = refusal;
  const refused = (message: string) =>
    atPath(
      site,
      path,
      'PSL_INVALID_INDEX',
      `Index field "${path}" on model "${key.model}": ${message}`,
    );
  switch (obstacle.kind) {
    case 'value':
      return refused(
        `"${partPath}" is not an embedded document. Index "${partPath}" itself, or a field of a composite type.`,
      );
    case 'anyValue': {
      const wildcard = obstacle.wildcardFits
        ? `, or index everything inside it with wildcard(${partPath})`
        : '';
      return refused(
        `"${partPath}" can hold any value, so nothing can check that the path exists. Declare what it holds as a \`type\`${wildcard}.`,
      );
    }
    case 'otherCollection':
      return refused(
        `"${partPath}" is stored in another collection. Put the index on model "${obstacle.model}".`,
      );
    default: {
      const later: FutureCase = obstacle.kind;
      throw new InvariantError(`An index path obstacle of kind "${later}" has no wording.`);
    }
  }
}

function valuelessPartWording(cause: ValuelessPart): string {
  switch (cause) {
    case 'optional':
      return 'is optional';
    case 'list':
      return 'is a list, which may be empty';
    case 'nullableElements':
      return 'is a list whose elements may be null';
    default:
      return 'may have no value';
  }
}

/** What a unique index on a path that may have no value does, and what to write instead. */
function uniquePathAdvice(refusal: OptionalUniquePathRefusal): string {
  const { storedPath, partPath, cause, filterFits, sparseFits } = refusal;
  const required =
    cause === 'optional'
      ? `Make "${partPath}" required`
      : cause === 'nullableElements'
        ? `Make the elements of "${partPath}" required`
        : undefined;
  if (filterFits) {
    return `MongoDB would allow only one document without a value there, and a unique index that allows more is not supported yet. ${required === undefined ? 'Choose' : `${required}, or choose`} which documents the index covers with \`filter\`, which names fields as MongoDB stores them, here "${storedPath}"${sparseFits ? ', or with `sparse: true`' : ''}.`;
  }
  const problem =
    'So one element of a list can have a value and another none, and MongoDB refuses the next document like that, with a filter too.';
  const sparse = 'leave out what has no value with `sparse: true`';
  if (required !== undefined) return `${problem} ${required}${sparseFits ? `, or ${sparse}` : ''}.`;
  return sparseFits
    ? `${problem} ${sparse.replace('leave', 'Leave')}.`
    : `${problem} No unique index can do this yet, so remove it.`;
}

/** The diagnostic for a unique index on a path that may have no value. */
export function optionalUniquePathDiagnostic(
  refusal: OptionalUniquePathRefusal,
  models: ReadonlyMap<string, ModelSites>,
): PslDiagnostic {
  const { key, path, partPath, cause } = refusal;
  const site = models.get(key.model)?.indexes[key.position];
  if (site === undefined) throw new InvariantError(`A refused index of "${key.model}" has a site.`);
  return atPath(
    site,
    path,
    'PSL_INVALID_INDEX',
    `Unique index field "${path}" on model "${key.model}": "${partPath}" ${valuelessPartWording(cause)}. ${uniquePathAdvice(refusal)}`,
  );
}

function validatorDiagnostic(
  refusal: MongoContractRefusal,
  sites: SchemaSites,
): PslDiagnostic | ContractSourceDiagnostic {
  switch (refusal.kind) {
    case 'enumBsonType':
    case 'enumNotListable':
    case 'enumMemberNotListable': {
      const site = sites.enums.get(refusal.enumName);
      if (site === undefined) throw new InvariantError(`Enum "${refusal.enumName}" has a site.`);
      const subject = `enum "${refusal.enumName}"`;
      const base = { code: 'PSL_EXTENSION_INVALID_VALUE', sourceId: site.block.sourceId };
      if (refusal.kind === 'enumBsonType') {
        return { ...base, message: `${subject} ${refusal.refusal.reason}`, span: site.codecSpan };
      }
      if (refusal.kind === 'enumNotListable') {
        return {
          ...base,
          message: `${subject} @@type codec "${refusal.codecId}" ${refusal.reason}`,
          span: site.codecSpan,
        };
      }
      return {
        ...base,
        message: `${subject} member "${refusal.member}" ${refusal.reason}`,
        span: site.block.memberSpans[refusal.member] ?? site.codecSpan,
      };
    }
    case 'fieldBsonType':
    case 'documentId': {
      const owner = refusal.kind === 'fieldBsonType' ? refusal.owner.name : refusal.modelName;
      const field = fieldSiteOf(sites, {
        kind: 'field',
        owner: { kind: 'model', name: owner },
        field: refusal.fieldName,
      });
      return atField(
        field,
        refusal.kind === 'fieldBsonType' ? 'PSL_UNSUPPORTED_FIELD_TYPE' : 'PSL_MONGO_ID_INVALID',
        `Field "${owner}.${field.symbol.name}" ${refusal.kind === 'fieldBsonType' ? refusal.refusal.reason : refusal.reason}`,
      );
    }
    case 'embeddedModelHasVariants':
      throw new InvariantError('A PSL schema writes no embed relations.');
    default: {
      const later: FutureCase = refusal.kind;
      throw new InvariantError(
        `The PSL interpreter words every validator refusal of its own release, not "${later}".`,
      );
    }
  }
}

const UNSUPPORTED_NAME_REASON =
  'which JavaScript reads as the prototype of an object rather than as a key. Choose another name.';

function unsupportedNameDiagnostic(
  refusal: Extract<BuildRefusal, { kind: 'nameUnsupported' }>,
  sites: SchemaSites,
): PslDiagnostic | ContractSourceDiagnostic {
  const code = 'PSL_STORED_NAME_UNSUPPORTED';
  const { key, name } = refusal;
  switch (key.kind) {
    case 'model':
      return at(
        modelSitesOf(sites, key.model).declaration,
        code,
        `A model is named "${name}", ${UNSUPPORTED_NAME_REASON}`,
      );
    case 'collectionSettings':
      return at(
        modelSitesOf(sites, key.model).declaration,
        code,
        `Model "${key.model}" is stored in collection "${name}", ${UNSUPPORTED_NAME_REASON}`,
      );
    case 'valueObject': {
      const site = sites.valueObjects.get(key.valueObject);
      if (site === undefined) throw new InvariantError(`A refused type "${name}" has a site.`);
      return at(site, code, `A composite type is named "${name}", ${UNSUPPORTED_NAME_REASON}`);
    }
    case 'enum': {
      const site = sites.enums.get(key.enumName);
      if (site === undefined) throw new InvariantError(`A refused enum "${name}" has a site.`);
      return {
        code,
        message: `An enum is named "${name}", ${UNSUPPORTED_NAME_REASON}`,
        sourceId: site.block.sourceId,
        span: site.block.span,
      };
    }
    case 'field':
      return atField(
        fieldSiteOf(sites, key),
        code,
        `A field of ${key.owner.kind === 'model' ? 'model' : 'composite type'} "${key.owner.name}" is named "${name}", ${UNSUPPORTED_NAME_REASON}`,
      );
    case 'relation':
      return atField(
        fieldSiteOf(sites, {
          kind: 'field',
          owner: { kind: 'model', name: key.model },
          field: key.relation,
        }),
        code,
        `A relation of model "${key.model}" is named "${name}", ${UNSUPPORTED_NAME_REASON}`,
      );
  }
}

/**
 * The diagnostic for one refusal of the builder, at the place in the schema it is about, worded as PSL words it. A source position comes from the refusal's key.
 */
export function refusalDiagnostic(
  refusal: BuildRefusal,
  sites: SchemaSites,
): PslDiagnostic | ContractSourceDiagnostic {
  switch (refusal.kind) {
    case 'nameUnsupported':
      return unsupportedNameDiagnostic(refusal, sites);
    case 'storedNameUnsupported': {
      const { key } = refusal;
      if (key.kind === 'relation') {
        throw new InvariantError('A PSL schema writes no embed relations.');
      }
      return atField(
        fieldSiteOf(sites, key),
        'PSL_STORED_NAME_UNSUPPORTED',
        `Field "${key.owner.name}.${key.field}" ${refusal.reason}. Give the field another stored name with @map.`,
      );
    }
    case 'storedNameDuplicate': {
      const model = refusal.key.owner.name;
      return atField(
        fieldSiteOf(sites, refusal.key),
        'PSL_DUPLICATE_STORED_NAME',
        `Fields "${model}.${refusal.firstField}" and "${model}.${refusal.key.field}" are both stored as "${refusal.storedName}". Give each field its own stored name with @map.`,
      );
    }
    case 'restatedBaseFieldDiffers':
      return atField(
        fieldSiteOf(sites, refusal.key),
        'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" restates field "${refusal.key.field}" of base model "${refusal.baseModel}" with a different ${refusal.differences.map(differenceWording).join(' and ')}. A variant's documents are checked against the base's field, so declare it exactly as the base does, or remove it from the variant.`,
      );
    case 'storedNameSharedWithBase':
      return atField(
        fieldSiteOf(sites, refusal.key),
        'PSL_DUPLICATE_STORED_NAME',
        `Fields "${refusal.baseModel}.${refusal.baseField}" and "${refusal.key.owner.name}.${refusal.key.field}" are both stored as "${refusal.storedName}", and a variant's documents hold its base's fields too. Give each field its own stored name with @map.`,
      );
    case 'documentIdOnVariant':
      return atField(
        fieldSiteOf(sites, refusal.key),
        'PSL_MONGO_ID_INVALID',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" is stored as _id, but the base model "${refusal.baseModel}" declares no field stored as _id. All variants share the documents' one _id, so declare it on "${refusal.baseModel}" instead.`,
      );
    case 'valueObjectFieldStoredName': {
      const field = fieldSiteOf(sites, refusal.key);
      const site = field.map ?? { source: field.source, span: field.symbol.span };
      return at(
        site,
        'PSL_MONGO_TYPE_FIELD_MAP_UNSUPPORTED',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" has @map, but a field of a composite type is stored under its own name. Remove @map, or rename the field to the name it is stored under.`,
      );
    }
    case 'relationLocalFieldUnknown': {
      const { model, relation } = refusal.key;
      return atField(
        fieldSiteOf(sites, {
          kind: 'field',
          owner: { kind: 'model', name: model },
          field: relation,
        }),
        'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        `Relation field "${model}.${relation}" joins on field "${refusal.fieldName}", which model "${model}" does not declare`,
      );
    }
    case 'relationNullability': {
      const { model, relation } = refusal.key;
      return relationNullabilityDiagnostic(
        fieldSiteOf(sites, {
          kind: 'field',
          owner: { kind: 'model', name: model },
          field: relation,
        }),
        model,
        refusal.ownsForeignKey,
      );
    }
    case 'variantCollectionDiffers': {
      const base = modelSitesOf(sites, refusal.key.model).base;
      if (base === undefined) throw new InvariantError('A variant has a @@base site.');
      return at(
        base,
        'PSL_MONGO_VARIANT_SEPARATE_COLLECTION',
        `Mongo variant "${refusal.key.model}" cannot use a different collection than its base "${refusal.baseModel}". Mongo only supports single-collection polymorphism.`,
      );
    }
    case 'indexFieldUnknown':
    case 'indexPathBlocked':
    case 'indexShape':
    case 'indexScopeConflict':
    case 'indexDuplicate': {
      const { model, position } = refusal.key;
      const site = modelSitesOf(sites, model).indexes[position];
      if (site === undefined)
        throw new InvariantError(`Index ${position} of "${model}" has a site.`);
      switch (refusal.kind) {
        case 'indexFieldUnknown': {
          const { path, owner, fieldName } = refusal;
          return atPath(
            site,
            path,
            'PSL_INDEX_FIELD_NOT_FOUND',
            path === fieldName
              ? `Index on model "${model}" references unknown field "${fieldName}"`
              : `Index on model "${model}" references unknown field "${path}": "${owner.name}" has no field "${fieldName}"`,
          );
        }
        case 'indexPathBlocked':
          return indexPathBlockedDiagnostic(refusal, site);
        case 'indexShape':
          return at(
            site,
            'PSL_INVALID_INDEX',
            refusal.rule === 'wildcard-with-type'
              ? `wildcard() fields cannot be combined with type: ${wildcardTypeOf(site.index)}`
              : ((Object.hasOwn(INDEX_SHAPE_MESSAGES, refusal.rule)
                  ? INDEX_SHAPE_MESSAGES[refusal.rule]?.(model)
                  : undefined) ??
                  `Index on model "${model}" breaks the index rule "${refusal.rule}"`),
          );
        case 'indexScopeConflict':
          return at(
            site,
            'PSL_INVALID_INDEX',
            `Variant "${model}" index conflicts with discriminator scope: ${refusal.reason}`,
          );
        case 'indexDuplicate':
          return at(
            site,
            'PSL_INVALID_INDEX',
            `${site.label} has the same keys and options as ${indexSiteOf(sites, refusal.firstModel, refusal.firstPosition).label}, in collection "${refusal.collection}", but another name. MongoDB cannot hold both.${refusal.equalByDefaultCollation ? " An index without a collation gets the collection's default collation, or simple when the collection has none, so their collations are the same." : ''} Remove one of them, or give them the same \`map\`.`,
          );
      }
      break;
    }
    case 'indexNameDuplicate': {
      const { model, position } = refusal.key;
      const site = modelSitesOf(sites, model).indexes[position];
      if (site === undefined)
        throw new InvariantError(`Index ${position} of "${model}" has a site.`);
      return at(
        site,
        'PSL_INVALID_INDEX',
        `${site.label} is named "${refusal.name}", as is ${indexSiteOf(sites, refusal.firstModel, refusal.firstPosition).label}, in collection "${refusal.collection}". An index without \`map\` is named after its keys and directions. Give one of them another name with \`map\`.`,
      );
    }
    case 'generatedOnValueObject':
      return generatedOnValueObjectDiagnostic(
        fieldSiteOf(sites, refusal.key),
        refusal.key.owner.name,
      );
    case 'generatorPhaseSetTwice':
      throw new InvariantError(
        `Field "${refusal.key.owner.name}.${refusal.key.field}" sets a phase twice, which PSL refuses as a repeated type alias attribute before building.`,
      );
    case 'generatedList':
      return generatedListDiagnostic(
        fieldSiteOf(sites, refusal.key),
        `Field "${refusal.key.owner.name}.${refusal.key.field}"`,
      );
    case 'documentIdGeneratedOnUpdate':
      return documentIdOnUpdateDiagnostic(
        fieldSiteOf(sites, refusal.key),
        `Field "${refusal.key.owner.name}.${refusal.key.field}"`,
      );
    case 'generatedOnVariant': {
      const field = fieldSiteOf(sites, refusal.key);
      return atField(
        field,
        'PSL_GENERATOR_ON_VARIANT_FIELD',
        `Generated value on variant "${refusal.key.owner.name}" field "${refusal.key.field}": execution defaults apply to every document in collection "${refusal.collection}", so declare them on the base model.`,
      );
    }
    case 'generatedConflict': {
      const field = fieldSiteOf(sites, refusal.key);
      return atField(
        field,
        'PSL_GENERATOR_CONFLICT',
        `Generated value on "${refusal.key.owner.name}.${refusal.key.field}" sets different execution defaults than "${refusal.otherModel}.${refusal.otherField}" for field "${field.storedName}" of collection "${refusal.collection}". Generate the same values on both models.`,
      );
    }
    case 'typeParamsInvalid': {
      const field = fieldSiteOf(sites, refusal.key);
      const label = `Field "${refusal.key.owner.name}.${refusal.key.field}"`;
      return atFieldCall(
        field,
        'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        `${label} has type parameters its type refuses: ${refusal.problem.message}`,
      );
    }
    case 'enumMemberProblem': {
      const site = sites.enums.get(refusal.enumName);
      if (site === undefined) throw new InvariantError(`Enum "${refusal.enumName}" has a site.`);
      return enumMemberProblemDiagnostic(refusal.problem, site.block);
    }
    case 'enumUnknown': {
      const field = fieldSiteOf(sites, refusal.key);
      return atField(
        field,
        'PSL_UNRESOLVED_REFERENCE',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" is typed by enum "${refusal.enumName}", which the schema does not declare`,
      );
    }
    case 'discriminatorValueDuplicate': {
      const base = modelSitesOf(sites, refusal.key.variant).base;
      if (base === undefined) throw new InvariantError('A variant has a @@base site.');
      return at(
        base,
        'PSL_DUPLICATE_DISCRIMINATOR_VALUE',
        `Discriminator value "${refusal.value}" is used by both "${refusal.firstVariant}" and "${refusal.key.variant}" on base model "${refusal.baseModel}"`,
      );
    }
    case 'discriminatorFieldUnknown':
    case 'discriminatorField':
    case 'discriminatorAndBase':
    case 'discriminatorWithoutVariants': {
      const model = refusal.key.model;
      const site = modelSitesOf(sites, model).discriminator;
      if (site === undefined) throw new InvariantError('A base has a @@discriminator site.');
      switch (refusal.kind) {
        case 'discriminatorFieldUnknown':
          return at(
            site,
            'PSL_DISCRIMINATOR_FIELD_NOT_FOUND',
            `Discriminator field "${refusal.fieldName}" is not a field on model "${model}"`,
          );
        case 'discriminatorField':
          return at(
            site,
            'PSL_INVALID_ATTRIBUTE_ARGUMENT',
            describeDiscriminatorRefusal(refusal.refusal, {
              modelName: model,
              fieldName: refusal.fieldName,
              typeName: discriminatorTypeName(sites, model, refusal.fieldName),
              enumName: undefined,
              variantName: () => model,
            }),
          );
        case 'discriminatorAndBase':
          return at(
            site,
            'PSL_DISCRIMINATOR_AND_BASE',
            `Model "${model}" cannot have both @@discriminator and @@base`,
          );
        case 'discriminatorWithoutVariants':
          return at(
            site,
            'PSL_ORPHANED_DISCRIMINATOR',
            `Model "${model}" has @@discriminator but no variant models declare @@base(${model}, ...)`,
          );
      }
      break;
    }
    case 'discriminatorValue': {
      const base = modelSitesOf(sites, refusal.key.variant).base;
      if (base === undefined) throw new InvariantError('A variant has a @@base site.');
      const valueSite = { source: base.source, span: base.valueSpan };
      if (refusal.refusal.kind === 'unreadable') {
        return { ...refusal.refusal.refusal, ...valueSite.source.at(valueSite.span) };
      }
      return at(
        valueSite,
        'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        describeDiscriminatorRefusal(refusal.refusal, {
          modelName: refusal.baseModel,
          fieldName: refusal.fieldName,
          typeName: discriminatorTypeName(sites, refusal.baseModel, refusal.fieldName),
          enumName: refusal.enumName,
          variantName: (variant) => variant,
        }),
      );
    }
    case 'baseWithoutDiscriminator': {
      const base = modelSitesOf(sites, refusal.key.variant).base;
      if (base === undefined) throw new InvariantError('A variant has a @@base site.');
      return at(
        base,
        'PSL_ORPHANED_BASE',
        `Model "${refusal.key.variant}" declares @@base(${refusal.baseModel}, ...) but "${refusal.baseModel}" has no @@discriminator`,
      );
    }
    case 'validator':
      return validatorDiagnostic(refusal.refusal, sites);
    case 'duplicateModel':
    case 'duplicateValueObject':
    case 'ownedModelHasCollection':
    case 'ownerOnVariant':
    case 'rootWithoutCollection':
    case 'referenceToModelWithoutCollection':
    case 'embeddedModelNotOwned':
    case 'embeddedModelHasCollection':
    case 'embeddedModelContainsItself':
    case 'embeddedModelIsVariant':
    case 'embedRelationOnVariant':
    case 'collectionSettingWithoutCollection':
    case 'collectionSettingTwice':
    case 'generatorUnknown':
    case 'generatorNotApplicable':
    case 'generatedWithoutCollection':
    case 'enumKeyMismatch':
    case 'listedVariantMissing':
    case 'baseUnknown':
    case 'variantWithoutValue':
      throw new InvariantError(`A PSL definition cannot be refused with "${refusal.kind}".`);
    default: {
      const later: FutureCase = refusal.kind;
      throw new InvariantError(
        `The PSL interpreter words every refusal of its own release, not "${later}".`,
      );
    }
  }
}

/** The key type a wildcard index combines with. */
function wildcardTypeOf(index: IndexNode): string {
  return (
    Object.values(index.fields).find(
      (direction) => direction === 'hashed' || direction === '2d' || direction === '2dsphere',
    ) ?? 'hashed'
  ).toString();
}

function discriminatorTypeName(sites: SchemaSites, model: string, fieldName: string): string {
  return sites.fields.get(fieldSiteKey(model, fieldName))?.symbol.typeName ?? fieldName;
}

function differenceWording(difference: RestatedFieldDifference): string {
  switch (difference) {
    case 'storedName':
      return '@map';
    case 'type':
      return 'type';
    case 'nullable':
      return 'optionality';
    case 'many':
      return 'list shape';
    default:
      return difference;
  }
}
