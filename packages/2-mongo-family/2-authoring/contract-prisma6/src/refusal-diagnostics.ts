import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import {
  type EnumBlockSite,
  enumMemberProblemDiagnostic,
} from '@internal/framework-components/authoring';
import type {
  BuildRefusal,
  FieldKey,
  RefusalKey,
} from '@internal/mongo-contract-ts/contract-builder';
import type { PslSpan } from '@internal/psl-parser';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { prisma6Diagnostic } from './diagnostics';

type RelationKey = Extract<RefusalKey, { readonly kind: 'relation' }>;
type UnsupportedNameRefusal = Extract<BuildRefusal, { readonly kind: 'nameUnsupported' }>;

const SHARED_COLLECTION_EDIT =
  'Prisma 6 refuses two models stored in one collection. Give each model its own collection with @@map.';

/** Where a part of a Prisma 6 schema is written. */
export interface Site {
  readonly sourceId: string;
  readonly span: PslSpan;
}

export interface IndexSite extends Site {
  /** How the schema writes the index, such as `@@index([email]) on model "User"`. */
  readonly label: string;
}

export interface FieldSite extends Site {
  readonly storedName: string;
}

type WordedKind =
  | 'relationNullability'
  | 'generatedList'
  | 'generatedOnValueObject'
  | 'valueObjectFieldStoredName';

/** What the reader says if the builder refuses a field for one of these reasons, whose words depend on how the schema writes the field. */
export type RefusalWords = Map<string, () => ContractSourceDiagnostic>;

export function refusalWordsKey(kind: WordedKind, owner: string, field: string): string {
  return JSON.stringify([kind, owner, field]);
}

export interface Prisma6Sites {
  readonly fields: Map<string, FieldSite>;
  /** Each model's indexes, in the order the definition lists them. */
  readonly indexes: Map<string, readonly IndexSite[]>;
  readonly enums: ReadonlyMap<string, EnumBlockSite>;
  /** Each model, composite type and enum. */
  readonly declarations: ReadonlyMap<string, Site>;
  /** Where each model names its collection: its `@@map`, or the model without one. */
  readonly collections: ReadonlyMap<string, Site>;
  readonly words: RefusalWords;
}

export function fieldSiteKey(model: string, field: string): string {
  return JSON.stringify([model, field]);
}

function fieldSiteOf(sites: Prisma6Sites, key: FieldKey | RelationKey): FieldSite | undefined {
  return key.kind === 'field'
    ? sites.fields.get(fieldSiteKey(key.owner.name, key.field))
    : sites.fields.get(fieldSiteKey(key.model, key.relation));
}

function nameSite(sites: Prisma6Sites, { key }: UnsupportedNameRefusal): Site | undefined {
  switch (key.kind) {
    case 'field':
    case 'relation':
      return fieldSiteOf(sites, key);
    case 'collectionSettings':
      return sites.collections.get(key.model);
    case 'model':
      return sites.declarations.get(key.model);
    case 'valueObject':
      return sites.declarations.get(key.valueObject);
    case 'enum':
      return sites.declarations.get(key.enumName);
  }
}

/** Whether another refusal already tells the user to change the same name. */
export function isToldByAnother(refusal: BuildRefusal): boolean {
  switch (refusal.kind) {
    case 'generatedConflict':
      return refusal.key.owner.name === refusal.otherModel;
    case 'nameUnsupported':
      return refusal.key.kind === 'collectionSettings' && refusal.key.model === refusal.name;
    default:
      return false;
  }
}

function unexplained(refusal: BuildRefusal, sourceId: string): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_CONTRACT_INVALID',
    `This schema gives a contract that Prisma 8 rejects (${refusal.kind}), and the Prisma 6 MongoDB contract source has no specific diagnostic for the cause. This is a bug in Prisma ORM; please report it with this schema.`,
    sourceId,
    undefined,
  );
}

function unsupportedNameSubject(refusal: UnsupportedNameRefusal): string {
  const { key, name } = refusal;
  switch (key.kind) {
    case 'model':
      return `A model is named "${name}"`;
    case 'collectionSettings':
      return `Model "${key.model}" is stored in collection "${name}"`;
    case 'valueObject':
      return `A composite type is named "${name}"`;
    case 'enum':
      return `An enum is named "${name}"`;
    case 'field':
      return `A field of ${key.owner.kind === 'model' ? 'model' : 'composite type'} "${key.owner.name}" is named "${name}"`;
    case 'relation':
      return `A relation of model "${key.model}" is named "${name}"`;
  }
}

function unsupportedNameWords(subject: UnsupportedNameRefusal['subject']): string {
  switch (subject) {
    case 'model':
      return 'a model';
    case 'valueObject':
      return 'a composite type';
    case 'enum':
      return 'an enum';
    case 'collection':
      return 'a collection';
    case 'root':
      return 'a root';
    case 'field':
    case 'valueObjectField':
      return 'a field';
    case 'relation':
      return 'a relation';
    default:
      throw new InvariantError(`The contract builder refused the name of a subject "${subject}".`);
  }
}

/** Whether the builder calls a composite type's field unknown only because the reader rejected it. The reader has then already reported the field and left it out of what it gave the builder. */
export function isAboutRejectedCompositeField(refusal: BuildRefusal, sites: Prisma6Sites): boolean {
  return (
    refusal.kind === 'indexFieldUnknown' &&
    refusal.owner.kind === 'valueObject' &&
    sites.fields.has(fieldSiteKey(refusal.owner.name, refusal.fieldName))
  );
}

/** Prisma 6 accepts such a name only for a collection: a name in its schema starts with a letter. */
function unsupportedNameEdit({ key, name }: UnsupportedNameRefusal): string {
  return key.kind === 'collectionSettings'
    ? `Rename the collection in the database, with db.getCollection("${name}").renameCollection("<new name>"), and write the new name in @@map. Stop the Prisma 6 app while you do both.`
    : 'Prisma 6 refuses this name too. Rename it.';
}

/**
 * The reader's diagnostic for one refusal of the builder, at the place in the schema it is about. A refusal the reader cannot place is reported as a bug in the reader, as a contract Prisma 8 rejects.
 */
export function refusalDiagnostic(
  refusal: BuildRefusal,
  sites: Prisma6Sites,
  fallbackSourceId: string,
): ContractSourceDiagnostic {
  switch (refusal.kind) {
    case 'nameUnsupported': {
      const site = nameSite(sites, refusal);
      return {
        code: 'PSL_STORED_NAME_UNSUPPORTED',
        message: `${unsupportedNameSubject(refusal)}, which JavaScript reads as the prototype of an object rather than as a key. Prisma 8 cannot read or write ${unsupportedNameWords(refusal.subject)} of that name. ${unsupportedNameEdit(refusal)}`,
        sourceId: site?.sourceId ?? fallbackSourceId,
        ...ifDefined('span', site?.span),
      };
    }
    case 'storedNameUnsupported': {
      const { key } = refusal;
      if (key.kind !== 'field') break;
      const site = fieldSiteOf(sites, key);
      if (site === undefined) break;
      return {
        code: 'PSL_STORED_NAME_UNSUPPORTED',
        message: `Field "${key.owner.name}.${key.field}" ${refusal.reason}. Prisma 8 cannot read or write a field stored under that name. Give the field another name in @map, and rename the key in every stored document, because the Prisma 6 client reads only the name in the schema. Stop the Prisma 6 app while you do both.`,
        sourceId: site.sourceId,
        span: site.span,
      };
    }
    case 'storedNameDuplicate': {
      const site = fieldSiteOf(sites, refusal.key);
      if (site === undefined) break;
      const model = refusal.key.owner.name;
      return {
        code: 'PSL_DUPLICATE_STORED_NAME',
        message: `Fields "${model}.${refusal.firstField}" and "${model}.${refusal.key.field}" are both stored as "${refusal.storedName}". Prisma 6 refuses this too. Give each field its own stored name with @map.`,
        sourceId: site.sourceId,
        span: site.span,
      };
    }
    case 'indexFieldUnknown':
    case 'indexPathBlocked': {
      const site = sites.indexes.get(refusal.key.model)?.[refusal.key.position];
      if (site === undefined) break;
      const { code, problem } =
        refusal.kind === 'indexFieldUnknown'
          ? {
              code: 'PSL_INDEX_FIELD_NOT_FOUND',
              problem: `"${refusal.owner.name}" has no field "${refusal.fieldName}". Prisma 6 refuses this too. Correct the name.`,
            }
          : {
              code: 'PSL_INVALID_INDEX',
              problem: `"${refusal.partPath}" is not a composite type. Prisma 6 refuses this too. List "${refusal.partPath}" itself.`,
            };
      return {
        code,
        message: `${site.label} lists "${refusal.path}", but ${problem}`,
        sourceId: site.sourceId,
        span: site.span,
      };
    }
    case 'indexShape': {
      const site = sites.indexes.get(refusal.key.model)?.[refusal.key.position];
      if (site === undefined) break;
      if (refusal.rule === 'document-id') {
        const prisma6 = site.label.startsWith('@@index')
          ? "Prisma 6's `db push` fails on this one too"
          : 'Prisma 6 refuses this one too';
        return prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
          `${site.label} has only the id. MongoDB always has an index on \`_id\`, and ${prisma6}. Remove it; nothing else changes.`,
          site.sourceId,
          site.span,
        );
      }
      if (refusal.rule !== 'second-text-index') break;
      const hasOther = sites.indexes
        .get(refusal.key.model)
        ?.slice(0, refusal.key.position)
        .some(({ label }) => label.startsWith('@@fulltext'));
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_TEXT_INDEX_LIMIT',
        hasOther === true
          ? `Model "${refusal.key.model}" has more than one @@fulltext; MongoDB allows one text index per collection, and Prisma 6 refuses this too. Merge the fields into one @@fulltext.`
          : `Model "${refusal.key.model}" has a @@fulltext, but another model stored in the same collection has one too; MongoDB allows one text index per collection. ${SHARED_COLLECTION_EDIT}`,
        site.sourceId,
        site.span,
      );
    }
    case 'relationNullability': {
      const worded = sites.words.get(
        refusalWordsKey(refusal.kind, refusal.key.model, refusal.key.relation),
      );
      if (worded === undefined) break;
      return worded();
    }
    case 'generatedList':
    case 'generatedOnValueObject':
    case 'valueObjectFieldStoredName': {
      const worded = sites.words.get(
        refusalWordsKey(refusal.kind, refusal.key.owner.name, refusal.key.field),
      );
      if (worded === undefined) break;
      return worded();
    }
    case 'indexDuplicate': {
      const site = sites.indexes.get(refusal.key.model)?.[refusal.key.position];
      const first = sites.indexes.get(refusal.firstModel)?.[refusal.firstPosition];
      if (site === undefined || first === undefined) break;
      const edit =
        refusal.firstModel === refusal.key.model
          ? "Prisma 6's `db push` fails on them too. Remove one of them."
          : SHARED_COLLECTION_EDIT;
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
        `${site.label} and ${first.label} are the same index, with the same keys and options, in collection "${refusal.collection}". MongoDB cannot hold two identical indexes in one collection. ${edit}`,
        site.sourceId,
        site.span,
      );
    }
    case 'indexNameDuplicate': {
      const site = sites.indexes.get(refusal.key.model)?.[refusal.key.position];
      const first = sites.indexes.get(refusal.firstModel)?.[refusal.firstPosition];
      if (site === undefined || first === undefined) break;
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_INDEX_NAME_DUPLICATE',
        `${site.label} and ${first.label} are both named "${refusal.name}" in collection "${refusal.collection}". MongoDB cannot hold two indexes with one name in a collection. ${SHARED_COLLECTION_EDIT}`,
        site.sourceId,
        site.span,
      );
    }
    case 'validator': {
      const problem = refusal.refusal;
      if (problem.kind !== 'documentId') break;
      const site = sites.fields.get(fieldSiteKey(problem.modelName, problem.fieldName));
      if (site === undefined) break;
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_ID_INVALID',
        `Field "${problem.modelName}.${problem.fieldName}" is the model's @id, but its type can hold a value MongoDB refuses as "_id", such as an array. Declare the id with the type its stored values have, such as String or Int. The Prisma 6 client then reads and writes the id as that type, so change the code that uses it too. If the stored ids are objects, or have more than one type, no other Prisma 6 type reads them (its client fails on an id with a composite type): this model cannot use this contract source until they are rewritten, along with every field that refers to them.`,
        site.sourceId,
        site.span,
      );
    }
    case 'documentIdGeneratedOnUpdate': {
      const site = fieldSiteOf(sites, refusal.key);
      if (site === undefined) break;
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_ID_INVALID',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" is the model's @id, but it has @updatedAt, and MongoDB refuses to change the "_id" of a document. Remove @updatedAt, and give the id @default(now()) if it has no default: the Prisma 6 client then still fills the id on create, and no longer sets it on update.`,
        site.sourceId,
        site.span,
      );
    }
    case 'generatedConflict': {
      const site = fieldSiteOf(sites, refusal.key);
      if (site === undefined) break;
      return prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_GENERATED_VALUE_CONFLICT',
        `Field "${refusal.key.owner.name}.${refusal.key.field}" generates its value differently from "${refusal.otherModel}.${refusal.otherField}", which is stored in the same field "${site.storedName}" of collection "${refusal.collection}". ${SHARED_COLLECTION_EDIT}`,
        site.sourceId,
        site.span,
      );
    }
    case 'enumMemberProblem': {
      const site = sites.enums.get(refusal.enumName);
      if (site === undefined) break;
      return enumMemberProblemDiagnostic(refusal.problem, site);
    }
    default:
      break;
  }
  return unexplained(refusal, fallbackSourceId);
}
