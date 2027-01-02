import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { JoinTypeMismatch } from '@internal/mongo-contract';
import type { PslSpan } from '@internal/psl-parser';
import { relationsWarning } from './warnings';

interface JoinedFieldPair {
  readonly local: string;
  readonly target: string;
  readonly localOptional: boolean;
  readonly targetOptional: boolean;
  readonly mismatch: JoinTypeMismatch | undefined;
}

/** A relation whose key can never equal the field it refers to in MongoDB. */
export interface LeftOutRelation {
  readonly model: string;
  readonly field: string;
  readonly collection: string;
  readonly targetModel: string;
  readonly targetCollection: string;
  readonly fieldPairs: readonly JoinedFieldPair[];
  /** The relation fields on the target model that point back to this one. The contract leaves them out too. */
  readonly backRelations: readonly { readonly field: string; readonly list: boolean }[];
  /** Whether the other side is marked `@ignore`. The Prisma 6 client then has neither side, so nothing is lost. */
  readonly ignoredInPrisma6: boolean;
  readonly sourceId: string;
  readonly span: PslSpan;
}

/** The names a variable in a query cannot have: the words JavaScript reserves, and `db`, the client. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(
  'arguments await break case catch class const continue db debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
    ' ',
  ),
);

function rootAccessor(collection: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(collection)
    ? `db.orm.${collection}`
    : `db.orm[${JSON.stringify(collection)}]`;
}

function variableOf(model: string): string {
  const name = `${model.charAt(0).toLowerCase()}${model.slice(1)}`;
  return RESERVED_NAMES.has(name) ? `${name}Document` : name;
}

/** The JavaScript expression, for the query shown in the warning, that converts the value of `valueCode` to the type of the field it is compared with. Prisma 8 reads bytes as a `Uint8Array` and an ObjectId as hexadecimal text, so text and an ObjectId need no conversion. */
function conversionCode(
  valueCode: string,
  valueTypes: readonly string[],
  fieldTypes: readonly string[],
): string {
  if (fieldTypes.includes('objectId') && valueTypes.includes('binData')) {
    return `Buffer.from(${valueCode}).toString('hex')`;
  }
  if (fieldTypes.includes('binData') && valueTypes.includes('objectId')) {
    return `Buffer.from(${valueCode}, 'hex')`;
  }
  return valueCode;
}

function filterFor(
  fieldPairs: readonly JoinedFieldPair[],
  document: string,
  filteredSide: 'local' | 'target',
): string {
  const conditions = fieldPairs.map(({ local, target, mismatch }) => {
    const { localTypes = [], targetTypes = [] } = mismatch ?? {};
    return filteredSide === 'target'
      ? `${target}: ${conversionCode(`${document}.${local}`, localTypes, targetTypes)}`
      : `${local}: ${conversionCode(`${document}.${target}`, targetTypes, localTypes)}`;
  });
  return `{ ${conditions.join(', ')} }`;
}

function nullCheck(fields: readonly string[]): string {
  return fields.length === 0 ? '' : `, after a check that ${fields.join(' and ')} is not null`;
}

function linesOf(relation: LeftOutRelation): string[] {
  const { model, field, targetModel, fieldPairs, backRelations } = relation;
  const types = fieldPairs.flatMap(({ local, target, mismatch }) =>
    mismatch === undefined
      ? []
      : [
          `${model}.${local} is ${mismatch.localTypes.join(' or ')}, ${targetModel}.${target} is ${mismatch.targetTypes.join(' or ')}`,
        ],
  );
  const holder = variableOf(model);
  const targetHolder = variableOf(targetModel);
  const localCheck = nullCheck(
    fieldPairs.flatMap((pair) => (pair.localOptional ? [`${holder}.${pair.local}`] : [])),
  );
  const targetCheck = nullCheck(
    fieldPairs.flatMap((pair) => (pair.targetOptional ? [`${targetHolder}.${pair.target}`] : [])),
  );
  const names = [
    `${model}.${field} (${targetModel})`,
    ...backRelations.map((back) => `${targetModel}.${back.field} (${model})`),
  ];
  return [
    `${names.join(' and ')}: ${types.join('; ')}`,
    `  ${model}.${field}: ${rootAccessor(relation.targetCollection)}.where(${filterFor(fieldPairs, holder, 'target')}).first()${localCheck}`,
    ...backRelations.map(
      (back) =>
        `  ${targetModel}.${back.field}: ${rootAccessor(relation.collection)}.where(${filterFor(fieldPairs, targetHolder, 'local')}).${back.list ? 'all' : 'first'}()${targetCheck}`,
    ),
  ];
}

export function relationTypesNeverEqualWarning(
  leftOut: readonly LeftOutRelation[],
): ContractSourceDiagnostic | undefined {
  const relations = leftOut.filter(({ ignoredInPrisma6 }) => !ignoredInPrisma6);
  return relationsWarning({
    code: 'PSL.PRISMA6_MONGO_RELATION_TYPES_NEVER_EQUAL',
    intro:
      'The contract leaves these relations out, on both sides, because each joins two fields stored as different BSON types. MongoDB never matches those, so an include in Prisma 8 would find nothing. The Prisma 6 client still loads them, because it converts the key before it compares. The fields themselves are in the contract. In Prisma 8, use the queries below instead of an include. They load the related documents of one document; for a list of documents, collect the keys and load all related documents with one `in` query. Do not convert the stored values while Prisma 6 still writes them.',
    lines: relations.flatMap(linesOf),
    first: relations[0],
  });
}
