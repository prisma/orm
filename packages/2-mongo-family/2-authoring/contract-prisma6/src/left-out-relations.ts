import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { JoinTypeMismatch } from '@internal/mongo-contract';
import type { PslSpan } from '@internal/psl-parser';
import { listingWarning } from './warnings';

interface LeftOutKey {
  readonly local: string;
  readonly target: string;
  readonly optional: boolean;
  readonly mismatch: JoinTypeMismatch | undefined;
}

/** A relation whose key can never equal the field it refers to in MongoDB. */
export interface LeftOutRelation {
  readonly model: string;
  readonly field: string;
  readonly collection: string;
  readonly targetModel: string;
  readonly targetCollection: string;
  readonly keys: readonly LeftOutKey[];
  /** The relation fields back that the contract leaves out with it. */
  readonly backs: readonly { readonly field: string; readonly list: boolean }[];
  readonly sourceId: string;
  readonly span: PslSpan;
}

const RESERVED_WORDS: ReadonlySet<string> = new Set(
  'await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(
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
  return RESERVED_WORDS.has(name) ? `${name}Document` : name;
}

/** `value` as the type of the field it is compared with. Prisma 8 reads bytes as a `Uint8Array` and an ObjectId as hexadecimal text; text and an ObjectId need no conversion. */
function convertedTo(
  comparedTypes: readonly string[],
  value: string,
  valueTypes: readonly string[],
): string {
  if (comparedTypes.includes('objectId') && valueTypes.includes('binData')) {
    return `Buffer.from(${value}).toString('hex')`;
  }
  if (comparedTypes.includes('binData') && valueTypes.includes('objectId')) {
    return `Buffer.from(${value}, 'hex')`;
  }
  return value;
}

function filterFor(
  keys: readonly LeftOutKey[],
  document: string,
  compared: 'local' | 'target',
): string {
  const conditions = keys.map(({ local, target, mismatch }) => {
    const { localTypes = [], targetTypes = [] } = mismatch ?? {};
    return compared === 'target'
      ? `${target}: ${convertedTo(targetTypes, `${document}.${local}`, localTypes)}`
      : `${local}: ${convertedTo(localTypes, `${document}.${target}`, targetTypes)}`;
  });
  return `{ ${conditions.join(', ')} }`;
}

function linesOf(relation: LeftOutRelation): string[] {
  const { model, field, targetModel, keys, backs } = relation;
  const types = keys.flatMap(({ local, target, mismatch }) =>
    mismatch === undefined
      ? []
      : [
          `${model}.${local} is ${mismatch.localTypes.join(' or ')}, ${targetModel}.${target} is ${mismatch.targetTypes.join(' or ')}`,
        ],
  );
  const holder = variableOf(model);
  const optional = keys.filter((key) => key.optional).map(({ local }) => `${holder}.${local}`);
  const nullCheck =
    optional.length === 0 ? '' : `, after a check that ${optional.join(' and ')} is not null`;
  const names = [
    `${model}.${field} (${targetModel})`,
    ...backs.map((back) => `${targetModel}.${back.field} (${model})`),
  ];
  return [
    `${names.join(' and ')}: ${types.join('; ')}`,
    `  ${model}.${field}: ${rootAccessor(relation.targetCollection)}.where(${filterFor(keys, holder, 'target')}).first()${nullCheck}`,
    ...backs.map(
      (back) =>
        `  ${targetModel}.${back.field}: ${rootAccessor(relation.collection)}.where(${filterFor(keys, variableOf(targetModel), 'local')}).${back.list ? 'all' : 'first'}()`,
    ),
  ];
}

/** The warning that lists the relations the contract leaves out because their fields can never match, or undefined when there are none. */
export function relationsLeftOut(
  relations: readonly LeftOutRelation[],
): ContractSourceDiagnostic | undefined {
  return listingWarning({
    code: 'PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT',
    intro:
      'The contract leaves these relations out, on both sides, because each joins two fields stored as different BSON types. MongoDB never matches those, so an include in Prisma 8 would find nothing. The Prisma 6 client goes on loading them, because it converts the key to the type of the id itself. The fields themselves are in the contract. In Prisma 8, use the queries below instead of an include. They load the related documents of one document; for a list of documents, collect the keys and load all related documents with one `in` query, as the `prisma-8` skill shows. Do not convert the stored values while Prisma 6 still writes them.',
    lines: relations.flatMap(linesOf),
    first: relations[0],
  });
}
