import type { DiffableNode, SchemaNodeRef } from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { blindCast } from '@internal/utils/casts';
import { RelationalSchemaNodeKind } from './schema-node-kinds';
import type { SqlAnnotations } from './sql-column-ir';
import { assertNode, defineNonEnumerable, SqlSchemaIRNode } from './sql-schema-ir-node';

export type SqlReferentialAction = 'noAction' | 'restrict' | 'cascade' | 'setNull' | 'setDefault';

export interface SqlForeignKeyIRInput {
  readonly columns: readonly string[];
  readonly referencedTable: string;
  readonly referencedColumns: readonly string[];
  /** Schema (namespace) of the referenced table — populated by adapters that introspect cross-schema FKs. */
  readonly referencedSchema?: string;
  readonly name?: string;
  readonly onDelete?: SqlReferentialAction;
  readonly onUpdate?: SqlReferentialAction;
  readonly annotations?: SqlAnnotations;
  /**
   * The real live DDL namespace of the referenced table, comparable across
   * the two diff sides. Contract-derived trees stamp it explicitly (resolving
   * namespace ids — including the unbound sentinel — to the DDL namespace);
   * introspected FKs default it to `referencedSchema`, whose value already
   * is the live namespace. Folded into `id` in place of the raw value so an
   * unbound-namespace contract FK pairs with its introspected counterpart.
   */
  readonly resolvedReferencedNamespace?: string;
  /**
   * The referenced table's node, as the root-anchored chain the differ pairs
   * siblings with. Stamped by the derivation, which holds the parent
   * (database/namespace) context the chain's shape depends on. Never
   * compared by `isEqualTo`.
   */
  readonly dependsOn?: readonly SchemaNodeRef[];
}

/**
 * Schema IR node for a foreign-key constraint as observed by
 * introspection. The `referencedTable` / `referencedColumns` field
 * names match the introspection vocabulary (`pg_constraint.confkey`,
 * etc.) and intentionally differ from the Contract IR's nested
 * `references: { table, columns }` shape so that the verifier's
 * structural comparison stays explicit about which side it's reading.
 *
 * Implements `DiffableNode` so a foreign key is directly a table's diff-tree
 * child. `id` is derived from the referencing/referenced coordinates rather
 * than `name` — the same tuple that makes two FK constraints the same
 * constraint — so two FKs with the same coordinates are paired by the differ
 * (including on targets like SQLite whose introspected FKs carry no name).
 * `isEqualTo` then compares the constraint name when both sides carry one,
 * along with the referential actions, so name drift is surfaced and can be
 * planned as a rename instead of leaving operations targeting a missing name.
 */
export class SqlForeignKeyIR extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = RelationalSchemaNodeKind.foreignKey;

  readonly columns: readonly string[];
  readonly referencedTable: string;
  readonly referencedColumns: readonly string[];
  declare readonly referencedSchema?: string;
  declare readonly name?: string;
  declare readonly onDelete?: SqlReferentialAction;
  declare readonly onUpdate?: SqlReferentialAction;
  declare readonly annotations?: SqlAnnotations;
  declare readonly resolvedReferencedNamespace?: string;
  /** See {@link SqlForeignKeyIRInput.dependsOn}. Non-enumerable so it stays out of JSON and structural equality, matching `SqlColumnIR.codecRef`. */
  declare readonly dependsOn?: readonly SchemaNodeRef[];

  constructor(input: SqlForeignKeyIRInput) {
    super();
    this.columns = input.columns;
    this.referencedTable = input.referencedTable;
    this.referencedColumns = input.referencedColumns;
    if (input.referencedSchema !== undefined) this.referencedSchema = input.referencedSchema;
    if (input.name !== undefined) this.name = input.name;
    if (input.onDelete !== undefined) this.onDelete = input.onDelete;
    if (input.onUpdate !== undefined) this.onUpdate = input.onUpdate;
    if (input.annotations !== undefined) this.annotations = input.annotations;
    const resolvedReferencedNamespace = input.resolvedReferencedNamespace ?? input.referencedSchema;
    if (resolvedReferencedNamespace !== undefined) {
      this.resolvedReferencedNamespace = resolvedReferencedNamespace;
    }
    defineNonEnumerable(this, 'dependsOn', input.dependsOn);
    freezeNode(this);
  }

  get id(): string {
    const referencedNamespace = this.resolvedReferencedNamespace ?? '';
    return `foreign-key:${this.columns.join(',')}->${referencedNamespace}.${this.referencedTable}(${this.referencedColumns.join(',')})`;
  }

  children(): readonly DiffableNode[] {
    return [];
  }

  static is(node: SqlSchemaIRNode): node is SqlForeignKeyIR {
    return node.nodeKind === RelationalSchemaNodeKind.foreignKey;
  }

  /**
   * Compares constraint names (when both sides carry one) and referential
   * actions with `this` as the expected side: `noAction` is the database
   * default and equivalent to an undeclared action, and drift is flagged only
   * when `this` (expected) declares a normalized action.
   */
  isEqualTo(other: DiffableNode): boolean {
    const node = blindCast<
      SqlSchemaIRNode,
      'every diff-tree node the differ pairs is a SqlSchemaIRNode'
    >(other);
    assertNode(node, 'SqlForeignKeyIR', SqlForeignKeyIR.is);
    if (this.name !== undefined && node.name !== undefined && this.name !== node.name) {
      return false;
    }
    return (
      referentialActionMatches(this.onDelete, node.onDelete) &&
      referentialActionMatches(this.onUpdate, node.onUpdate)
    );
  }
}

function referentialActionMatches(
  expected: SqlReferentialAction | undefined,
  actual: SqlReferentialAction | undefined,
): boolean {
  const normalizedExpected = expected === 'noAction' ? undefined : expected;
  if (normalizedExpected === undefined) return true;
  const normalizedActual = actual === 'noAction' ? undefined : actual;
  return normalizedExpected === normalizedActual;
}
