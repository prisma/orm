import type {
  OperationCodecTraits,
  OperationDescriptor,
  OperationDescriptors,
  SettledOperations,
} from '@internal/operations';
import { createOperationRegistry } from '@internal/operations';
import type { QueryOperationTypeEntry } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { RENAME_ADVICE } from './rename-advice';

export interface SqlLoweringSpec {
  readonly targetFamily: 'sql';
  readonly template: string;
}

/**
 * Runtime shape of a SQL operation entry — tightened beyond the framework's
 * target-agnostic `OperationEntry` so `impl` returns a codec-exact
 * `QueryOperationReturn` instead of `unknown`. Consumers (ORM column helper,
 * sql-builder `fns` dispatch) can read `result.returnType.codecId` without a
 * cast.
 */
export type SqlOperationEntry = QueryOperationTypeEntry;

export type SqlOperationDescriptor = OperationDescriptor<SqlOperationEntry>;

export type SqlOperationDescriptors = OperationDescriptors<SqlOperationEntry>;

/**
 * The query operations of a composed stack, keyed by name and by the codec each applies to.
 *
 * `fnsFallback` holds, for each name, the operations whose name no later release of ours added: every third-party extension's, and those our own extensions have in 8.0. `fns.<name>` calls the one there when its first argument chooses no operation by codec, so an extension's call keeps its meaning when the target or one of our extensions later adds the name.
 */
export interface SqlQueryOperations extends SettledOperations<SqlOperationEntry> {
  readonly fnsFallback: ReadonlyMap<string, readonly SqlOperationEntry[]>;
}

/** The names of our built-in surface in 8.0: the `fns` functions, the members of an ORM field and the aggregates the SQL targets have, which `fns` offers where a query aggregates. No package's query operation may take one, the target's included. */
const builtinNames: ReadonlySet<string> = new Set([
  'and',
  'asc',
  'avg',
  'avgDecimal',
  'buildAst',
  'count',
  'countBigInt',
  'desc',
  'eq',
  'exists',
  'gt',
  'gte',
  'in',
  'isNotNull',
  'isNull',
  'like',
  'lt',
  'lte',
  'max',
  'min',
  'ne',
  'neq',
  'notExists',
  'notIn',
  'or',
  'raw',
  'returnType',
  'sum',
  'sumBigInt',
]);

/** The query operations the SQL targets in this repository have in 8.0. Only an extension's operation may not take one: an extension must not provide an operation its target provides (ADR 342). */
const targetOperationNames: ReadonlySet<string> = new Set([
  'add',
  'divide',
  'fullTextHeadline',
  'fullTextMatches',
  'fullTextRank',
  'ilike',
  'integerDivide',
  'multiply',
  'phrasetoTsquery',
  'plaintoTsquery',
  'subtract',
  'toTsquery',
  'websearchToTsquery',
]);

/** The query operations each extension this repository releases for SQL stacks has in 8.0, by package id; every such extension has an entry, with no names when it has no operations. An operation one of them adds later is left out of `fnsFallback`, as the target's are, so it gives way in `fns` to an extension that already has its name (ADR 342). Unlike the targets' names, these are not refused for other extensions. */
const ourExtensionOperationNames: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['arktype-json', new Set()],
  ['citext', new Set()],
  ['cube', new Set()],
  [
    'fuzzystrmatch',
    new Set([
      'fuzzyDifference',
      'fuzzyDmetaphone',
      'fuzzyDmetaphoneAlt',
      'fuzzyLevenshtein',
      'fuzzyLevenshteinLessEqual',
      'fuzzyMetaphone',
      'fuzzySoundex',
    ]),
  ],
  ['hstore', new Set()],
  [
    'ltree',
    new Set([
      'isAncestorOf',
      'isDescendantOf',
      'lca',
      'matchesLquery',
      'matchesLtxtquery',
      'nlevel',
      'subltree',
      'subpath',
    ]),
  ],
  [
    'pg_trgm',
    new Set([
      'trgmDistance',
      'trgmSimilar',
      'trgmSimilarity',
      'trgmStrictWordDistance',
      'trgmStrictWordSimilar',
      'trgmStrictWordSimilarity',
      'trgmWordDistance',
      'trgmWordSimilar',
      'trgmWordSimilarity',
    ]),
  ],
  ['pgcrypto', new Set()],
  [
    'pgvector',
    new Set([
      'binaryQuantize',
      'cosineDistance',
      'cosineSimilarity',
      'innerProduct',
      'l1Distance',
      'l2Distance',
      'l2Normalize',
      'negativeInnerProduct',
      'subvector',
      'vectorDims',
      'vectorNorm',
    ]),
  ],
  [
    'postgis',
    new Set([
      'stArea',
      'stBuffer',
      'stCentroid',
      'stContains',
      'stCoveredBy',
      'stCovers',
      'stCrosses',
      'stDisjoint',
      'stDistance',
      'stDistanceMeters',
      'stDistanceSphere',
      'stDwithin',
      'stDwithinMeters',
      'stEquals',
      'stIntersects',
      'stIntersectsBbox',
      'stLength',
      'stMakeEnvelope',
      'stMakePoint',
      'stOverlaps',
      'stPerimeter',
      'stSetSrid',
      'stTouches',
      'stTransform',
      'stWithin',
    ]),
  ],
  ['supabase', new Set()],
  ['unaccent', new Set(['unaccent'])],
]);

function givesWayToExtensions(name: string, contributedBy: string, targetId: string): boolean {
  if (contributedBy === targetId) return true;
  const namesAt8 = ourExtensionOperationNames.get(contributedBy);
  return namesAt8 !== undefined && !namesAt8.has(name);
}

/**
 * The names an extension's query operation may not take: our built-in surface in 8.0 (the `fns` functions, the members of an ORM field and the SQL targets' aggregates), which no package's operation may take, the target's included, and the query operations the SQL targets in this repository have in 8.0, which only an extension's may not.
 *
 * Refusing the targets' 8.0 operation names enforces ADR 342's rule that an extension must not provide an operation its target provides, whatever codecs the two would reach; it is not a list that lets a later name give way. A name of any of these kinds added after 8.0.0 does not go on this list, because that would refuse every extension that already has an operation with its name; such an operation keeps its name and wins over ours, and `fns` calls it when its first argument chooses no operation by codec.
 */
export const reservedQueryOperationNames: ReadonlySet<string> = new Set([
  ...builtinNames,
  ...targetOperationNames,
]);

/** Names a JavaScript object or a promise already gives a meaning: the members of `Object.prototype` and `then`. A contributed operation of such a name, on an ORM field, in `fns` or as a reducer on a collection, would change how that object behaves, or make it thenable. */
export const objectMemberNames: ReadonlySet<string> = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'then',
]);

interface Registered {
  readonly name: string;
  readonly entry: SqlOperationEntry;
  readonly contributedBy: string;
}

/** The SQL family's refusals for operations `fns.<name>` has no codec to choose between: two for list fields, and one without `self` beside another. */
function refuseWithoutCodecToChooseBy(name: string, registered: readonly Registered[]): void {
  const forLists = registered.filter(({ entry }) => entry.self?.many === true);
  const [firstList, secondList] = forLists;
  if (firstList !== undefined && secondList !== undefined) {
    const samePackage = firstList.contributedBy === secondList.contributedBy;
    throw structuredError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `${
        samePackage
          ? `Package "${firstList.contributedBy}" provides the query operation "${name}" twice`
          : `Packages "${firstList.contributedBy}" and "${secondList.contributedBy}" both provide the query operation "${name}"`
      } for list fields. List fields can have only one operation with a name. ${samePackage ? `Rename one of them in "${firstList.contributedBy}".` : RENAME_ADVICE}`,
      {
        meta: {
          operation: name,
          packIds: [...new Set([firstList.contributedBy, secondList.contributedBy])],
        },
      },
    );
  }
  const unbound = registered.find(({ entry }) => entry.self === undefined);
  const other = registered.find((candidate) => candidate !== unbound);
  if (unbound === undefined || other === undefined) return;
  const [first, second] =
    registered.indexOf(unbound) < registered.indexOf(other) ? [unbound, other] : [other, unbound];
  const samePackage = first.contributedBy === second.contributedBy;
  throw structuredError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    samePackage
      ? `Package "${first.contributedBy}" provides the query operation "${name}" twice. One of them applies to no field, so it is called only as fns.${name} and must have a name of its own. Rename one of them in "${first.contributedBy}".`
      : `Packages "${first.contributedBy}" and "${second.contributedBy}" both provide the query operation "${name}". The one from "${unbound.contributedBy}" applies to no field, so it is called only as fns.${name} and must have a name of its own. ${RENAME_ADVICE}`,
    {
      meta: { operation: name, packIds: [...new Set([first.contributedBy, second.contributedBy])] },
    },
  );
}

/**
 * A registry of the query operations a SQL stack composes.
 *
 * `register` refuses, from every package, a name of our built-in surface and a name in `objectMemberNames`. `settle` takes `targetId`, the component id the target and its adapter contribute under; every other contributor is an extension. It refuses an extension's operation named like a query operation the targets have in 8.0, what the framework registry refuses and, because `fns.<name>` has no codec to choose by among them, two operations of one name for list fields and an operation without `self` beside another of its name.
 */
export interface SqlOperationRegistry {
  register(name: string, descriptor: SqlOperationDescriptor, contributedBy: string): void;
  settle(codecs: Iterable<OperationCodecTraits>, targetId: string): SqlQueryOperations;
}

export function createSqlOperationRegistry(): SqlOperationRegistry {
  const registry = createOperationRegistry<SqlOperationEntry>();
  const registered: Registered[] = [];
  return {
    register(name, descriptor, contributedBy) {
      if (builtinNames.has(name)) {
        throw structuredError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${contributedBy}" provides the query operation "${name}", which is the name of a built-in function, field method or aggregate. Rename the operation in "${contributedBy}"; an extension avoids this by giving its operations a prefix of its own.`,
          { meta: { operation: name, packIds: [contributedBy] } },
        );
      }
      if (objectMemberNames.has(name)) {
        throw structuredError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${contributedBy}" provides the query operation "${name}", a name every JavaScript object or promise already has. Rename the operation in "${contributedBy}"; an extension avoids this by giving its operations a prefix of its own.`,
          { meta: { operation: name, packIds: [contributedBy] } },
        );
      }
      registry.register(name, descriptor, contributedBy);
      registered.push({ name, entry: descriptor, contributedBy });
    },
    settle(codecs, targetId) {
      const reserved = registered.find(
        ({ name, contributedBy }) => contributedBy !== targetId && targetOperationNames.has(name),
      );
      if (reserved !== undefined) {
        throw structuredError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Package "${reserved.contributedBy}" provides the query operation "${reserved.name}", which is the name of a query operation a SQL target has in 8.0. An extension must not provide an operation its target provides, so these names are kept for the targets: rename the operation in "${reserved.contributedBy}"; an extension avoids this by giving its operations a prefix of its own.`,
          { meta: { operation: reserved.name, packIds: [reserved.contributedBy] } },
        );
      }
      for (const name of new Set(registered.map((each) => each.name))) {
        refuseWithoutCodecToChooseBy(
          name,
          registered.filter((each) => each.name === name),
        );
      }
      const settled = registry.settle(codecs);
      const fnsFallback = new Map<string, SqlOperationEntry[]>();
      for (const { name, entry, contributedBy } of registered) {
        if (givesWayToExtensions(name, contributedBy, targetId)) continue;
        fnsFallback.set(name, [...(fnsFallback.get(name) ?? []), entry]);
      }
      return { ...settled, fnsFallback };
    },
  };
}
