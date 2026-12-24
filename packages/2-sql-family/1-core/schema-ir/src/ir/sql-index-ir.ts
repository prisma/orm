import type {
  DiffableNode,
  NodeMismatchExplanation,
  SchemaNodeRef,
} from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  type IndexColumn,
  type IndexOpclasses,
  indexColumnName,
  indexOpclassOf,
  isIndexColumn,
  isIndexOpclasses,
  nameOf,
  normalizeIndexOptionValue,
  type SqlObjectNaming,
} from '../naming';
import { RelationalSchemaNodeKind } from './schema-node-kinds';
import type { SqlAnnotations } from './sql-column-ir';
import { assertNode, defineNonEnumerable, SqlSchemaIRNode } from './sql-schema-ir-node';

/**
 * An index's element structure — exactly one of a column tuple or an opaque
 * expression, unrepresentable-otherwise at the type level. No discriminant
 * is stored (the node keeps flat readonly accessors); the constructor's xor
 * throw stays as the backstop for introspection rows and JSON-derived
 * inputs that bypass this union.
 */
export type SqlIndexElements =
  | {
      /** Column-tuple elements. */
      readonly columns: readonly IndexColumn[];
      readonly opclasses?: IndexOpclasses | undefined;
      readonly expression?: never;
    }
  | {
      readonly columns?: never;
      readonly opclasses?: never;
      /**
       * Opaque SQL: the entire element list between the parens of CREATE
       * INDEX — one string, never parsed.
       */
      readonly expression: string;
    };

export type SqlIndexIRInput = SqlIndexElements & {
  /** The node's identity. Read back off a built node with `namingOf`. */
  readonly naming: SqlObjectNaming;
  /** Opaque SQL: partial-index predicate (WHERE body, without the keyword). */
  readonly where: string | undefined;
  readonly unique: boolean;
  readonly type: string | undefined;
  readonly options: Record<string, unknown> | undefined;
  readonly annotations: SqlAnnotations | undefined;
  /**
   * The index's own column nodes, as root-anchored chains. The derivation
   * stamps them so an index is dropped before the columns it is built on
   * (Postgres auto-drops the index when a covered column goes). An expression
   * index stamps chains to every column of its table — a deterministic
   * over-approximation, since the opaque expression is never parsed. Never
   * compared by `isEqualTo`.
   */
  readonly dependsOn: readonly SchemaNodeRef[] | undefined;
  /**
   * Whether the index is partial (has a row predicate). Required: every
   * producer must assert partiality explicitly, because a partial unique
   * index does not guarantee at-most-one row per key and so cannot back a
   * 1:1 relation — "unknown" must not silently default to "total". Never
   * compared by `isEqualTo` and never serialized.
   */
  readonly partial: boolean;
  /**
   * The operator class of each column as introspection read it, by position: every key column of a live index has one, the default included. `opclasses` holds only what a contract states, and is compared with it. `contract infer` and the content hash never see it. Absent on an index a contract states, on an expression index and on a target without operator classes.
   */
  readonly liveOpclasses?: readonly (string | undefined)[] | undefined;
};

/**
 * Schema IR node for a secondary index as observed by introspection.
 * Unlike the Contract IR `Index`, the Schema IR carries an explicit
 * `unique` field — introspection sees the underlying index regardless
 * of whether the user expressed it as `@@index` or `@@unique`, and the
 * verifier needs to distinguish them when comparing to the Contract.
 *
 * Implements `DiffableNode` so an index is directly a table's diff-tree
 * child. Indexes are name-identified: every index — contract-derived or
 * introspected — carries its full physical name, and `id` is that name.
 * Names are catalog-unique per schema, so two indexes legitimately sharing
 * one column tuple (a unique index beside a redundant plain index) are two
 * distinct siblings, and expression indexes need no column tuple at all.
 *
 * `isEqualTo` is selected by the receiver (the differ always calls
 * `expected.isEqualTo(actual)`) and delegates to {@link contentEquals} —
 * the single node-owned content relation: both modes compare `unique`
 * strict, `type` and option values through the named normalization seams,
 * and `columns` ordered-strict when both sides carry them; an exact-named
 * receiver (`prefix === undefined`) additionally byte-compares
 * `expression`/`where` (both sides are reprints in the supported flow —
 * normalizing would only mask real drift); a wire-named receiver never
 * compares bodies (the wire-name hash already commits to them).
 *
 * `expression`, `where`, and `unique` are genuine SQL-family attributes —
 * functional and partial indexes are standard SQL that any SQL target may
 * introspect, so the family node must represent them; a target declining
 * to author them is a capability decision, not target-specificity.
 */
export class SqlIndexIR extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = RelationalSchemaNodeKind.index;

  readonly name: string;
  readonly unique: boolean;
  declare readonly prefix?: string;
  declare readonly columns?: readonly IndexColumn[];
  declare readonly opclasses?: IndexOpclasses;
  declare readonly expression?: string;
  declare readonly where?: string;
  declare readonly type?: string;
  declare readonly options?: Record<string, unknown>;
  declare readonly annotations?: SqlAnnotations;
  /** See {@link SqlIndexIRInput.dependsOn}. Non-enumerable so it stays out of JSON and structural equality, matching `SqlColumnIR.codecRef`. */
  declare readonly dependsOn?: readonly SchemaNodeRef[];
  /** See {@link SqlIndexIRInput.partial}. Non-enumerable so it stays out of JSON and structural equality, matching `dependsOn`. */
  declare readonly partial: boolean;
  /** See {@link SqlIndexIRInput.liveOpclasses}. Non-enumerable so it stays out of JSON and structural equality, matching `partial`. */
  declare readonly liveOpclasses?: readonly (string | undefined)[];

  constructor(input: SqlIndexIRInput) {
    super();
    const name = nameOf(input.naming);
    if ((input.columns === undefined) === (input.expression === undefined)) {
      throw new InvariantError(
        `SqlIndexIR "${name}": exactly one of columns or expression must be set.`,
      );
    }
    if (input.columns !== undefined && !input.columns.every(isIndexColumn)) {
      throw new InvariantError(
        `SqlIndexIR "${name}": an object column must carry a direction or nulls and only name, direction and nulls keys.`,
      );
    }
    if (input.opclasses !== undefined && !isIndexOpclasses(input.opclasses, input.columns ?? [])) {
      throw new InvariantError(
        `SqlIndexIR "${name}": opclasses must give an operator class to one or more of the index's columns, and to nothing else.`,
      );
    }
    this.name = name;
    this.unique = input.unique;
    if (input.naming.kind === 'wire') this.prefix = input.naming.prefix;
    if (input.columns !== undefined) this.columns = input.columns;
    if (input.opclasses !== undefined) this.opclasses = input.opclasses;
    if (input.expression !== undefined) this.expression = input.expression;
    if (input.where !== undefined) this.where = input.where;
    const normalizedType = normalizeIndexType(input.type);
    if (normalizedType !== undefined) this.type = normalizedType;
    if (input.options !== undefined) this.options = input.options;
    if (input.annotations !== undefined) this.annotations = input.annotations;
    defineNonEnumerable(this, 'dependsOn', input.dependsOn);
    defineNonEnumerable(this, 'partial', input.partial);
    defineNonEnumerable(this, 'liveOpclasses', input.liveOpclasses);
    freezeNode(this);
  }

  get id(): string {
    return `index:${this.name}`;
  }

  children(): readonly DiffableNode[] {
    return [];
  }

  static from(value: SqlIndexIR | SqlIndexIRInput): SqlIndexIR {
    return value instanceof SqlIndexIR ? value : new SqlIndexIR(value);
  }

  static is(node: SqlSchemaIRNode): node is SqlIndexIR {
    return node.nodeKind === RelationalSchemaNodeKind.index;
  }

  /**
   * Mode-selected structural equality — see the class doc. Delegates to the
   * single node-owned relation: `columns` compare ordered-strict when both
   * sides carry them; an exact receiver (`prefix === undefined`)
   * byte-compares `expression ?? ''` and `where ?? ''`; a wire-named receiver
   * never compares bodies (the wire-name hash already commits to them).
   */
  isEqualTo(other: DiffableNode): boolean {
    const node = blindCast<
      SqlSchemaIRNode,
      'every diff-tree node the differ pairs is a SqlSchemaIRNode'
    >(other);
    assertNode(node, 'SqlIndexIR', SqlIndexIR.is);
    return this.contentEquals(node, {
      columnPresence: 'when-both-defined',
      bodies: this.prefix !== undefined ? 'ignored' : 'verbatim',
    });
  }

  /** For an index of the same name that differs, what each side holds where that is known: the operator classes of a column, and for an exact-named index the predicates. Optional, as on `DiffableNode`, so that the published class gains no required member. */
  explainMismatch?(actual: DiffableNode | undefined): NodeMismatchExplanation | undefined {
    if (!(actual instanceof SqlIndexIR)) return undefined;
    const opclass = opclassMismatch(this, actual);
    const predicate = predicateMismatch(this, actual);
    if (opclass === undefined) return predicate;
    return {
      text: predicate === undefined ? opclass : `${opclass} ${predicate.text}`,
      cause: 'differs',
    };
  }

  /**
   * The single index content-equality relation — every comparer (the differ
   * via {@link isEqualTo}, the planner's rename content-pairing) calls this
   * with its mode-appropriate strictness rather than growing a parallel
   * relation:
   *
   * - `columnPresence: 'when-both-defined'` (the differ's rule) compares
   *   the tuples ordered-strict only when both sides carry them — a paired
   *   node's identity already agreed, so a column node meeting an
   *   expression node skips the tuple.
   * - `columnPresence: 'matching'` (the rename-pairing rule) additionally
   *   requires presence to agree: a column index never pairs an expression
   *   index.
   * - `bodies: 'verbatim'` byte-compares `expression ?? ''` / `where ?? ''`
   *   (absent ≡ empty, no normalization — both sides are reprints in the
   *   supported flow); `bodies: 'ignored'` skips them (wire identity —
   *   the wire-name hash commits to the content).
   *
   * - `opclasses: 'when-stated'` (the default) compares a column's operator
   *   class only when the receiver states one: with the class the other side
   *   states, else with the one introspection read. An unstated class accepts
   *   any. `opclasses: 'matching'` requires both sides to state the same class
   *   or none, which makes the relation symmetric.
   *
   * `unique` compares strictly; `type` and option VALUES compare through
   * the named normalization seams below.
   */
  contentEquals(
    other: SqlIndexIR,
    strictness: {
      readonly columnPresence: 'when-both-defined' | 'matching';
      readonly bodies: 'verbatim' | 'ignored';
      readonly opclasses?: 'when-stated' | 'matching';
    },
  ): boolean {
    const columnsEqual =
      this.columns === undefined || other.columns === undefined
        ? strictness.columnPresence !== 'matching' || this.columns === other.columns
        : indexColumnsEqual(this.columns, other.columns) &&
          this.columns.every((_, i) =>
            strictness.opclasses === 'matching'
              ? statedOpclassAt(this, i) === statedOpclassAt(other, i)
              : statedOpclassMatches(this, other, i),
          );
    const structurallyEqual =
      this.unique === other.unique &&
      normalizeIndexType(this.type) === normalizeIndexType(other.type) &&
      indexOptionsEqual(this.options, other.options) &&
      columnsEqual;
    if (!structurallyEqual) return false;
    if (strictness.bodies === 'ignored') return true;
    return (
      (this.expression ?? '') === (other.expression ?? '') &&
      (this.where ?? '') === (other.where ?? '')
    );
  }
}

function statedOpclassAt(index: SqlIndexIR, position: number): string | undefined {
  const column = index.columns?.[position];
  return column === undefined
    ? undefined
    : indexOpclassOf(index.opclasses, indexColumnName(column));
}

function opclassAt(index: SqlIndexIR, position: number): string | undefined {
  return statedOpclassAt(index, position) ?? index.liveOpclasses?.[position];
}

/** Whether `actual` has the operator class `expected` states for the column at `position`. Any class matches one that is not stated. */
function statedOpclassMatches(expected: SqlIndexIR, actual: SqlIndexIR, position: number): boolean {
  const stated = statedOpclassAt(expected, position);
  return stated === undefined || stated === opclassAt(actual, position);
}

/** The first column whose stated operator class differs, with both classes by name. Says nothing when the columns differ, because a class belongs to a column and not to a position. */
function opclassMismatch(expected: SqlIndexIR, actual: SqlIndexIR): string | undefined {
  if (expected.columns === undefined || actual.columns === undefined) return undefined;
  if (!indexColumnsEqual(expected.columns, actual.columns)) return undefined;
  const position = expected.columns.findIndex((_, i) => !statedOpclassMatches(expected, actual, i));
  const column = expected.columns[position];
  if (column === undefined) return undefined;
  return `Column "${indexColumnName(column)}" of the index has the operator class "${statedOpclassAt(expected, position)}" in the contract, but ${describeOpclass(actual, position)}.`;
}

function describeOpclass(index: SqlIndexIR, position: number): string {
  const opclass = opclassAt(index, position);
  if (index.liveOpclasses !== undefined) {
    return opclass === undefined
      ? 'none in the database, where it is an INCLUDE column'
      : `"${opclass}" in the database`;
  }
  return opclass === undefined
    ? 'the contract it is compared with states none'
    : `"${opclass}" in the contract it is compared with`;
}

/** The predicates of an exact-named index, when they differ. A wire-named index never compares them: its name commits to them. */
function predicateMismatch(
  expected: SqlIndexIR,
  actual: SqlIndexIR,
): NodeMismatchExplanation | undefined {
  if (expected.prefix !== undefined) return undefined;
  if ((expected.where ?? '') === (actual.where ?? '')) return undefined;
  const shown = `The contract's index has ${shownPredicate(expected)}, and the database's index has ${shownPredicate(actual)}.`;
  const predicates = shown.includes('\\')
    ? `${shown} Each text is shown as a JSON string, so \\" stands for a double quote, \\\\ for a backslash and \\n for a line break.`
    : shown;
  const onlyPredicateTextDiffers =
    expected.where !== undefined &&
    actual.where !== undefined &&
    (expected.expression ?? '') === (actual.expression ?? '') &&
    expected.contentEquals(actual, { columnPresence: 'when-both-defined', bodies: 'ignored' });
  if (!onlyPredicateTextDiffers) return { text: predicates, cause: 'differs' };
  return {
    text: `${predicates} The two are compared exactly, and the database may store a predicate in a form of its own, so they can mean the same. If they do, write the predicate in the contract source as the database stores it.`,
    cause: 'possibly-equivalent',
  };
}

function shownPredicate({ where }: SqlIndexIR): string {
  return where === undefined ? 'no predicate' : `the predicate ${JSON.stringify(where)}`;
}

function indexColumnsEqual(a: readonly IndexColumn[], b: readonly IndexColumn[]): boolean {
  return a.length === b.length && a.every((column, i) => indexColumnEqual(column, b[i] ?? ''));
}

function indexColumnEqual(a: IndexColumn, b: IndexColumn): boolean {
  if (indexColumnName(a) !== indexColumnName(b)) return false;
  const aObject = typeof a === 'string' ? undefined : a;
  const bObject = typeof b === 'string' ? undefined : b;
  return (
    (aObject?.direction ?? 'asc') === (bObject?.direction ?? 'asc') &&
    aObject?.nulls === bObject?.nulls
  );
}

/**
 * The btree-default normalization seam: the default access method (`btree`
 * in every supported SQL target) normalizes to absent. Applied at
 * construction — every derivation path (contract tree, introspection, flat
 * family tree) builds through the class, so both compare sides are
 * symmetric by definition — and again inside
 * {@link SqlIndexIR.contentEquals} so the relation holds for any input.
 * The contract JSON and the wire-name content hash keep the authored
 * spelling: `@@index([a], type: "btree")` and `@@index([a])` are distinct
 * wire names — but content-equal after normalization, so a spelling change
 * between them converges as a rename via the planner's content
 * pairing (the hashes differ, so hash pairing never pairs them).
 */
function normalizeIndexType(type: string | undefined): string | undefined {
  return type === 'btree' ? undefined : type;
}

/**
 * Option-bag equality: same key set, values compared through
 * {@link normalizeIndexOptionValue} — Postgres introspection returns
 * reloptions values as catalog-reprint strings (`'70'`, `'on'`) while
 * contract option leaves are typed (number, boolean, string).
 */
function indexOptionsEqual(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  const aKeys = a ? Object.keys(a).sort() : [];
  const bKeys = b ? Object.keys(b).sort() : [];
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    if (aKeys[i] !== bKeys[i]) return false;
  }
  if (aKeys.length === 0) return true;
  for (const key of aKeys) {
    if (normalizeIndexOptionValue(a?.[key]) !== normalizeIndexOptionValue(b?.[key])) {
      return false;
    }
  }
  return true;
}
