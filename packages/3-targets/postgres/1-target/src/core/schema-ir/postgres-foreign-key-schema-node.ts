import type { DiffableNode } from '@internal/framework-components/control';
import { freezeNode } from '@internal/framework-components/ir';
import { SqlForeignKeyIR, type SqlForeignKeyIRInput } from '@internal/sql-schema-ir/types';
import { normalizeForeignKeyDeleteColumns } from '../foreign-key-delete-columns';

export interface PostgresForeignKeySchemaNodeInput extends SqlForeignKeyIRInput {
  readonly onDeleteColumns?: readonly string[];
}

/** PostgreSQL's optional column list on ON DELETE SET NULL / SET DEFAULT. */
export class PostgresForeignKeySchemaNode extends SqlForeignKeyIR {
  declare readonly onDeleteColumns?: readonly string[];

  constructor(input: PostgresForeignKeySchemaNodeInput) {
    super(input);
    const columns = normalizeForeignKeyDeleteColumns(input);
    if (columns !== undefined) this.onDeleteColumns = columns;
    freezeNode(this);
  }

  override isEqualTo(other: DiffableNode): boolean {
    if (!super.isEqualTo(other)) return false;
    if (this.onDelete !== 'setNull' && this.onDelete !== 'setDefault') return true;
    const expected = this.onDeleteColumns ?? this.columns;
    const actual =
      other instanceof PostgresForeignKeySchemaNode
        ? (other.onDeleteColumns ?? other.columns)
        : this.columns;
    return expected.length === actual.length && expected.every((column) => actual.includes(column));
  }
}
