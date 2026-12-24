import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { JoinTypeMismatch } from '@internal/mongo-contract';
import type { PslSpan } from '@internal/psl-parser';
import { listingWarning } from './warnings';

/** A relation whose key can never equal the field it refers to in MongoDB. */
export interface LeftOutRelation {
  readonly model: string;
  readonly field: string;
  readonly collection: string;
  readonly targetModel: string;
  readonly targetCollection: string;
  readonly keys: readonly {
    readonly local: string;
    readonly target: string;
    readonly mismatch: JoinTypeMismatch | undefined;
  }[];
  /** The relation field on the model it refers to, unless the contract has none. */
  readonly back: { readonly field: string; readonly list: boolean } | undefined;
  readonly sourceId: string;
  readonly span: PslSpan;
}

function rootAccessor(collection: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(collection)
    ? `db.orm.${collection}`
    : `db.orm[${JSON.stringify(collection)}]`;
}

function variableOf(model: string): string {
  return `${model.charAt(0).toLowerCase()}${model.slice(1)}`;
}

/** The value a query compares with the field on `side`. Prisma 8 reads a `Bytes` key as bytes and an ObjectId as hexadecimal text; a text key needs no conversion. */
function convertedTo(
  side: 'local' | 'target',
  value: string,
  mismatch: JoinTypeMismatch | undefined,
): string {
  const isBytesKey =
    mismatch?.localTypes.includes('binData') && mismatch.targetTypes.includes('objectId');
  if (!isBytesKey) return value;
  return side === 'target'
    ? `Buffer.from(${value}).toString('hex')`
    : `Buffer.from(${value}, 'hex')`;
}

function linesOf(relation: LeftOutRelation): string[] {
  const { model, field, targetModel, keys, back } = relation;
  const types = keys.flatMap(({ local, target, mismatch }) =>
    mismatch === undefined
      ? []
      : [
          `${model}.${local} is ${mismatch.localTypes.join(' or ')}, ${targetModel}.${target} is ${mismatch.targetTypes.join(' or ')}`,
        ],
  );
  const filter = (document: string, side: 'local' | 'target') => {
    const other = side === 'local' ? 'target' : 'local';
    return `{ ${keys.map((key) => `${key[side]}: ${convertedTo(side, `${variableOf(document)}.${key[other]}`, key.mismatch)}`).join(', ')} }`;
  };
  return [
    `${model}.${field} (${targetModel})${back === undefined ? '' : ` and ${targetModel}.${back.field} (${model})`}: ${types.join('; ')}`,
    `  ${model}.${field}: ${rootAccessor(relation.targetCollection)}.where(${filter(model, 'target')}).first()`,
    ...(back === undefined
      ? []
      : [
          `  ${targetModel}.${back.field}: ${rootAccessor(relation.collection)}.where(${filter(targetModel, 'local')}).${back.list ? 'all' : 'first'}()`,
        ]),
  ];
}

/** The warning that lists the relations the contract leaves out because their fields can never match, or undefined when there are none. */
export function relationsLeftOut(
  relations: readonly LeftOutRelation[],
): ContractSourceDiagnostic | undefined {
  return listingWarning({
    code: 'PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT',
    intro:
      'The contract leaves these relations out, on both sides, because each joins two fields stored as different BSON types. MongoDB never matches those, so an include in Prisma 8 would find nothing. The Prisma 6 client goes on loading them, because it converts the key to the type of the id itself. The fields themselves are in the contract. In Prisma 8, replace each include with the query below it. Do not convert the stored values while Prisma 6 still writes them.',
    lines: relations.flatMap(linesOf),
    first: relations[0],
  });
}
