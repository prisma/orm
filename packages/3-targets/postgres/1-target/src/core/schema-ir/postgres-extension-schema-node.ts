import type { ControlPolicy } from '@internal/contract/types';
import type { DiffableNode, NodeMismatchExplanation } from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { assertNode, SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import { postgresError } from '../errors';
import { PRISMA_TABLE_SCHEMAS, PRISMA_TABLES_SCHEMA } from '../prisma-tables';
import { PostgresSchemaNodeKind } from './schema-node-kinds';

/**
 * Where an extension is. A contract declares it in one schema (`declared`) or leaves it to the connection's search path (`searchPath`, the unbound namespace); a node read from the database knows the schema it is installed in and that connection's search path (`installed`).
 */
export type PostgresExtensionLocation = NonExhaustive<
  | { readonly kind: 'declared'; readonly schemaName: string }
  | { readonly kind: 'searchPath' }
  | {
      readonly kind: 'installed';
      readonly schemaName: string;
      /** The connection's search path, as `current_schemas(true)` reports it. */
      readonly searchPath: readonly string[];
    },
  'kind'
>;

type KnownExtensionLocation = Exclude<PostgresExtensionLocation, { readonly kind: FutureCase }>;

const KNOWN_LOCATION_KINDS: Readonly<Record<KnownExtensionLocation['kind'], true>> = {
  declared: true,
  searchPath: true,
  installed: true,
};

function isKnownExtensionLocation(
  location: PostgresExtensionLocation,
): location is KnownExtensionLocation {
  return Object.hasOwn(KNOWN_LOCATION_KINDS, location.kind);
}

/** The location of a node the constructor accepted, which is always one this release knows. */
export function knownExtensionLocation(
  location: PostgresExtensionLocation,
): KnownExtensionLocation {
  if (!isKnownExtensionLocation(location)) {
    throw new InvariantError(`An extension node has a location of kind "${location.kind}".`);
  }
  return location;
}

export interface PostgresExtensionSchemaNodeInput {
  readonly name: string;
  readonly location: PostgresExtensionLocation;
  /** The contract entity's control policy, on the expected side only. */
  readonly control: ControlPolicy | undefined;
}

/**
 * Schema-diff node for a Postgres extension. An extension's name is unique in the whole database, so the node sits on the database root and pairs by name alone; its location is compared, so an extension in another schema is one mismatch rather than a missing and an extra extension. An extension the contract leaves to the search path matches an installed one in any schema on the installed node's search path, and any contract-side node, since only a connection decides where it is. An extension a contract declares in a schema never matches one an earlier contract left to the search path, because it may be in any schema on it: the planner moves it with a checked `ALTER EXTENSION … SET SCHEMA`, which the runner skips when it is already there.
 */
export class PostgresExtensionSchemaNode extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = PostgresSchemaNodeKind.extension;

  readonly name: string;
  readonly location: PostgresExtensionLocation;
  declare readonly control?: ControlPolicy;

  constructor(input: PostgresExtensionSchemaNodeInput) {
    super();
    this.name = input.name;
    if (!isKnownExtensionLocation(input.location)) {
      throw postgresError(
        'MIGRATION.EXTENSION_LOCATION_UNKNOWN',
        `Extension "${input.name}" has a location of kind "${input.location.kind}", which this version does not read.`,
        { meta: { extensionName: input.name, kind: input.location.kind } },
      );
    }
    const location = input.location;
    this.location =
      location.kind === 'installed'
        ? Object.freeze({ ...location, searchPath: Object.freeze([...location.searchPath]) })
        : Object.freeze({ ...location });
    if (input.control !== undefined) this.control = input.control;
    freezeNode(this);
  }

  get id(): string {
    return this.name;
  }

  children(): readonly DiffableNode[] {
    return [];
  }

  isEqualTo(other: DiffableNode): boolean {
    const node = blindCast<
      SqlSchemaIRNode,
      'every diff-tree node the differ pairs is a SqlSchemaIRNode; the guard rejects other kinds'
    >(other);
    PostgresExtensionSchemaNode.assert(node);
    if (this.name !== node.name) return false;
    const expected = knownExtensionLocation(this.location);
    const actual = knownExtensionLocation(node.location);
    if (expected.kind === 'searchPath') {
      return actual.kind !== 'installed' || unboundMisplacement(this.name, actual) === undefined;
    }
    if (actual.kind === 'searchPath') return false;
    return expected.schemaName === actual.schemaName;
  }

  explainMismatch(actual: DiffableNode | undefined): NodeMismatchExplanation | undefined {
    if (actual === undefined) return undefined;
    const node = blindCast<SqlSchemaIRNode, 'the differ pairs this node with a SqlSchemaIRNode'>(
      actual,
    );
    if (!PostgresExtensionSchemaNode.is(node)) return undefined;
    const expected = knownExtensionLocation(this.location);
    const found = knownExtensionLocation(node.location);
    if (expected.kind === 'searchPath') {
      invariant(
        found.kind === 'installed',
        'an extension left to the search path differs only from an installed extension',
      );
      const misplacement = unboundMisplacement(this.name, found);
      invariant(misplacement !== undefined, 'an unbound extension differs only when misplaced');
      return {
        text: `extension "${this.name}" ${misplacement.problem}. ${misplacement.fix}`,
        cause: 'differs',
      };
    }
    if (found.kind === 'searchPath') {
      return {
        text: `extension "${this.name}" was left to the search path, so it may be in any schema on it, and the contract declares it in schema "${expected.schemaName}"`,
        cause: 'differs',
      };
    }
    return {
      text: `extension "${this.name}" is installed in schema "${found.schemaName}", and the contract declares it in schema "${expected.schemaName}". ${moveAdvice(this.name, expected.schemaName)}`,
      cause: 'differs',
    };
  }

  static is(node: SqlSchemaIRNode): node is PostgresExtensionSchemaNode {
    return node.nodeKind === PostgresSchemaNodeKind.extension;
  }

  static assert(node: SqlSchemaIRNode): asserts node is PostgresExtensionSchemaNode {
    assertNode(node, 'PostgresExtensionSchemaNode', PostgresExtensionSchemaNode.is);
  }
}

type InstalledLocation = Extract<PostgresExtensionLocation, { readonly kind: 'installed' }>;

function reservedSchemaReason(schemaName: string): string {
  return schemaName === PRISMA_TABLES_SCHEMA
    ? `PostgreSQL creates an extension declared in namespace unbound in the first schema on the connection's search path, which is "${schemaName}" when the connecting role is named "${schemaName}"`
    : 'An earlier Prisma release installed it there';
}

/** How to move an installed extension to the schema the contract declares it in. */
function moveAdvice(extensionName: string, schemaName: string): string {
  return `\`prisma db update\` plans the move, or add \`this.setExtensionSchema({ extension: '${extensionName}', schema: '${schemaName}' })\` to the migration \`prisma migration plan\` writes. An extension PostgreSQL cannot move, such as PostGIS, has to be dropped and created again in the new schema, with its data saved first.`;
}

/** What is wrong with where an extension declared in the unbound namespace is installed, and what fixes it; `undefined` when it is where the declaration wants it. */
export function unboundMisplacement(
  extensionName: string,
  location: InstalledLocation,
): { readonly problem: string; readonly fix: string } | undefined {
  if (PRISMA_TABLE_SCHEMAS.has(location.schemaName)) {
    return {
      problem: `is installed in schema "${location.schemaName}", which is reserved for Prisma's own tables. ${reservedSchemaReason(location.schemaName)}`,
      fix: `Declare it in a named schema instead, for example \`extension ${extensionName} {}\` for schema public. If it was already in "${location.schemaName}" before this command, also move it. ${moveAdvice(extensionName, 'public')}`,
    };
  }
  if (!location.searchPath.includes(location.schemaName)) {
    return {
      problem: `is installed in schema "${location.schemaName}", which is not on the search path (${location.searchPath.join(', ')})`,
      fix: `Add schema "${location.schemaName}" to the connection's search_path, or reinstall the extension in a schema on it.`,
    };
  }
  return undefined;
}
