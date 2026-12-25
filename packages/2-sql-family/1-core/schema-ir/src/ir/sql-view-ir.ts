import type { CodecRef, DataType, DataTypeParams } from '@internal/framework-components/codec';
import type { DiffableNode, NodeMismatchExplanation } from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { RelationalSchemaNodeKind } from './schema-node-kinds';
import {
  catalogTexts,
  type ReportedSqlType,
  type SqlColumnIRInput,
  type SqlColumnType,
  shownTypeOf,
  sqlColumnTypesEqual,
} from './sql-column-ir';
import { assertNode, defineNonEnumerable, SqlSchemaIRNode } from './sql-schema-ir-node';

export interface SqlViewColumnIRInput
  extends Pick<
    SqlColumnIRInput,
    'name' | 'typeText' | 'many' | 'codecRef' | 'storedType' | 'catalogText' | 'reportedType'
  > {
  /** The parameters of the stored type in its normal form. Absent on a contract-derived column whose author states none, and then not compared. */
  readonly storedTypeParams?: DataTypeParams;
}

/** One column of a view. It has no default, and no nullability either: a contract states that for a view, but no database records it. */
export class SqlViewColumnIR extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = RelationalSchemaNodeKind.viewColumn;

  readonly name: string;
  /** Empty where the database reports no type, as SQLite does for a computed column: nothing is then compared but the column's presence. */
  readonly typeText: string;
  declare readonly many?: boolean;
  declare readonly codecRef?: CodecRef;
  declare readonly storedType?: DataType;
  declare readonly storedTypeParams?: DataTypeParams;
  declare readonly catalogText?: string;
  declare readonly reportedType?: ReportedSqlType;

  constructor(input: SqlViewColumnIRInput) {
    super();
    this.name = input.name;
    this.typeText = input.typeText;
    if (input.many !== undefined) this.many = input.many;
    defineNonEnumerable(this, 'codecRef', input.codecRef);
    defineNonEnumerable(this, 'storedType', input.storedType);
    defineNonEnumerable(this, 'storedTypeParams', input.storedTypeParams);
    defineNonEnumerable(this, 'catalogText', input.catalogText);
    defineNonEnumerable(this, 'reportedType', input.reportedType);
    freezeNode(this);
  }

  get id(): string {
    return `column:${this.name}`;
  }

  isEqualTo(other: DiffableNode): boolean {
    const actual = viewColumn(other);
    return actual.typeText === '' || sqlColumnTypesEqual(this, withStatedParamsOnly(this, actual));
  }

  explainMismatch(other: DiffableNode | undefined): NodeMismatchExplanation | undefined {
    if (other === undefined) {
      return {
        text: `The view has no column "${this.name}". Add the column to the view's SQL, or remove it from the contract. \`db update\` doesn't change views.`,
        cause: 'differs',
      };
    }
    const actual = viewColumn(other);
    const texts = catalogTexts(this, actual);
    const declared = texts === undefined ? shownTypeOf(this) : `"${texts.expected}"`;
    const reported = texts === undefined ? shownTypeOf(actual) : `"${texts.actual}"`;
    const unclaimed =
      texts === undefined && actual.storedType === undefined
        ? ', which no data type in the configured stack declares'
        : '';
    return {
      text: `The contract column is ${declared} and the database column is ${reported}${unclaimed}.`,
      cause: 'differs',
    };
  }

  children(): readonly DiffableNode[] {
    return [];
  }

  static is(node: SqlSchemaIRNode): node is SqlViewColumnIR {
    return node.nodeKind === RelationalSchemaNodeKind.viewColumn;
  }
}

export interface SqlViewIRInput {
  readonly name: string;
  readonly columns: Readonly<Record<string, SqlViewColumnIR | SqlViewColumnIRInput>>;
  /** What the database has under the view's name when that is no view, such as `table`. Introspected side only. */
  readonly occupiedBy?: string;
  /** Why the database can't read the view it has, in its own words, such as `no such table: main.order`. Introspected side only. */
  readonly unreadable?: string;
  /** Why the database didn't let Prisma find out whether it can read the view, in its own words, such as that the user may not select from it. Introspected side only. */
  readonly unchecked?: string;
}

/** A view a contract declares, plain or materialized. Introspection reads only the views the contract declares, so a tree holds no others. */
export class SqlViewIR extends SqlSchemaIRNode implements DiffableNode {
  override readonly nodeKind = RelationalSchemaNodeKind.view;

  readonly name: string;
  readonly columns: Readonly<Record<string, SqlViewColumnIR>>;
  declare readonly occupiedBy?: string;
  declare readonly unreadable?: string;
  /** Nothing is known to be wrong with such a view, but it counts as a difference, so that no database is signed whose views were not checked. */
  declare readonly unchecked?: string;

  constructor(input: SqlViewIRInput) {
    super();
    this.name = input.name;
    this.columns = Object.freeze(
      Object.fromEntries(
        Object.entries(input.columns).map(([name, column]) => [
          name,
          column instanceof SqlViewColumnIR ? column : new SqlViewColumnIR(column),
        ]),
      ),
    );
    if (input.occupiedBy !== undefined) this.occupiedBy = input.occupiedBy;
    if (input.unreadable !== undefined) this.unreadable = input.unreadable;
    if (input.unchecked !== undefined) this.unchecked = input.unchecked;
    freezeNode(this);
  }

  get id(): string {
    return this.name;
  }

  isEqualTo(other: DiffableNode): boolean {
    const actual = viewNode(other);
    return (
      this.id === actual.id &&
      this.occupiedBy === actual.occupiedBy &&
      this.unreadable === actual.unreadable &&
      this.unchecked === actual.unchecked
    );
  }

  explainMismatch(other: DiffableNode | undefined): NodeMismatchExplanation | undefined {
    if (other === undefined) {
      return {
        text: `The database has no view "${this.name}". Create it with your own SQL, or remove it from the contract. \`db update\` doesn't create views.`,
        cause: 'differs',
      };
    }
    const { occupiedBy, unreadable, unchecked } = viewNode(other);
    if (unchecked !== undefined) {
      return {
        text: `The database has view "${this.name}", but Prisma can't tell whether it works: ${unchecked}.`,
        cause: 'differs',
      };
    }
    if (unreadable !== undefined) {
      return {
        text: `The database has view "${this.name}" and can't read it: ${unreadable}. Put back what it reads, or drop the view and create it again with other SQL. \`db update\` doesn't change views.`,
        cause: 'differs',
      };
    }
    if (occupiedBy === undefined) return undefined;
    return {
      text: `The contract declares a view, but the database has this under the name "${this.name}": ${occupiedBy}. Drop or rename that, and create the view with your own SQL. \`db update\` doesn't create views.`,
      cause: 'differs',
    };
  }

  children(): readonly DiffableNode[] {
    return Object.values(this.columns);
  }

  static is(node: SqlSchemaIRNode): node is SqlViewIR {
    return node.nodeKind === RelationalSchemaNodeKind.view;
  }
}

function schemaNode(node: DiffableNode): SqlSchemaIRNode {
  return blindCast<SqlSchemaIRNode, 'every diff-tree node the differ pairs is a SqlSchemaIRNode'>(
    node,
  );
}

function viewColumn(other: DiffableNode): SqlViewColumnIR {
  const node = schemaNode(other);
  assertNode(node, 'SqlViewColumnIR', SqlViewColumnIR.is);
  return node;
}

function viewNode(other: DiffableNode): SqlViewIR {
  const node = schemaNode(other);
  assertNode(node, 'SqlViewIR', SqlViewIR.is);
  return node;
}

/** The type of `actual` without the parameters `expected` doesn't state. */
function withStatedParamsOnly(expected: SqlViewColumnIR, actual: SqlViewColumnIR): SqlColumnType {
  const { storedType, storedTypeParams, many, catalogText, reportedType } = actual;
  const { catalogText: written } = expected;
  const statesParams = written !== undefined && withoutParams(written) !== written;
  return {
    ...ifDefined('storedType', storedType),
    ...ifDefined(
      'storedTypeParams',
      expected.storedTypeParams === undefined ? undefined : storedTypeParams,
    ),
    ...ifDefined('many', many),
    ...ifDefined('catalogText', catalogText),
    ...ifDefined(
      'reportedType',
      reportedType === undefined || statesParams
        ? reportedType
        : reportedWithoutParams(reportedType),
    ),
  };
}

function reportedWithoutParams(reported: ReportedSqlType): ReportedSqlType {
  const { qualifiedText } = reported;
  return {
    ...reported,
    text: withoutParams(reported.text),
    ...ifDefined(
      'qualifiedText',
      qualifiedText === undefined ? undefined : withoutParams(qualifiedText),
    ),
  };
}

/** A type's text without its parameters: `timestamp with time zone` for `timestamp(3) with time zone`. A quoted name may hold parentheses of its own. */
function withoutParams(typeText: string): string {
  return typeText.replace(/"(?:[^"]|"")*"|\([^()]*\)/g, (part) =>
    part.startsWith('"') ? part : '',
  );
}
