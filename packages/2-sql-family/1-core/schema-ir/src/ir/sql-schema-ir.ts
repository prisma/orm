import type { DiffableNode } from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { RelationalSchemaNodeKind } from './schema-node-kinds';
import type { SqlAnnotations } from './sql-column-ir';
import { defineNonEnumerable, SqlSchemaIRNode } from './sql-schema-ir-node';
import { SqlTableIR, type SqlTableIRInput } from './sql-table-ir';
import { SqlViewIR, type SqlViewIRInput } from './sql-view-ir';

export interface SqlSchemaIRInput {
  readonly tables: Record<string, SqlTableIR | SqlTableIRInput>;
  /** The views the contract declares. Introspection reads no others. */
  readonly views?: Readonly<Record<string, SqlViewIR | SqlViewIRInput>>;
  readonly annotations?: SqlAnnotations;
  /** The database's version text, as the database reported it. */
  readonly databaseVersionText?: string | undefined;
  /** `'contract'` for the tree a contract describes. Absent for a tree read from a database. */
  readonly derivedFrom?: 'contract';
}

/**
 * Root Schema IR node representing the complete database schema as
 * observed by introspection. Target-agnostic; used by both verifiers
 * (compare against intended Contract storage) and migration planners
 * (derive operations needed to reconcile).
 *
 * The constructor normalises nested `SqlTableIR` instances so
 * downstream walks see a uniform AST regardless of whether the input
 * was a plain-data literal or already-constructed class instances.
 *
 * Implements `DiffableNode` as the root of a flat (single-schema) diff
 * tree: `id` is the fixed sentinel `'database'` (roots have no siblings),
 * `isEqualTo` is identity (a container has no own attributes), and
 * `children()` yields the table nodes, then the views.
 */
export class SqlSchemaIR extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = RelationalSchemaNodeKind.schema;

  readonly tables: Readonly<Record<string, SqlTableIR>>;
  /** Absent when there are none. */
  declare readonly views?: Readonly<Record<string, SqlViewIR>>;
  declare readonly annotations?: SqlAnnotations;
  /** The database's version text as the database reported it, such as `8.4.3-log`, or `undefined` for a tree derived from a contract or when the database reported none. It is no part of the schema, so the diff never compares it. */
  declare readonly databaseVersionText?: string | undefined;
  /** Where the tree comes from: `'contract'`, or absent for a database. A plan asks the user for a view's SQL when it starts from a contract, and refuses when it starts from a database that lacks the view. It is no part of the schema: the diff never compares it, and it is non-enumerable, so that it stays out of JSON and structural equality. */
  declare readonly derivedFrom?: 'contract';

  constructor(input: SqlSchemaIRInput) {
    super();
    this.tables = Object.freeze(
      Object.fromEntries(
        Object.entries(input.tables).map(([key, t]) => [
          key,
          t instanceof SqlTableIR ? t : new SqlTableIR(t),
        ]),
      ),
    );
    if (input.views !== undefined && Object.keys(input.views).length > 0) {
      this.views = Object.freeze(
        Object.fromEntries(
          Object.entries(input.views).map(([key, view]) => [
            key,
            view instanceof SqlViewIR ? view : new SqlViewIR(view),
          ]),
        ),
      );
    }
    if (input.annotations !== undefined) this.annotations = input.annotations;
    if (input.databaseVersionText !== undefined)
      this.databaseVersionText = input.databaseVersionText;
    defineNonEnumerable(this, 'derivedFrom', input.derivedFrom);
    freezeNode(this);
  }

  get id(): string {
    return 'database';
  }

  isEqualTo(other: DiffableNode): boolean {
    return this.id === other.id;
  }

  children(): readonly DiffableNode[] {
    return [...Object.values(this.tables), ...Object.values(this.views ?? {})];
  }
}
