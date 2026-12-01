import { freezeNode } from '@internal/framework-components/ir';
import { type ReferentialAction, SqlNode } from '@internal/sql-contract/types';
import { postgresError } from './errors';
import { normalizeForeignKeyDeleteColumns } from './foreign-key-delete-columns';

export interface PostgresForeignKeyInput {
  readonly name: string;
  readonly namespaceId: string;
  readonly tableName: string;
  readonly columns: readonly string[];
  readonly references: {
    readonly namespaceId: string;
    readonly tableName: string;
    readonly columns: readonly string[];
  };
  readonly onDelete?: ReferentialAction;
  readonly onDeleteColumns?: readonly string[];
  readonly onUpdate?: ReferentialAction;
}

/** A physical PostgreSQL foreign key, independent of client relation fields. */
export class PostgresForeignKey extends SqlNode {
  override readonly kind = 'foreign_key' as const;
  readonly name: string;
  readonly namespaceId: string;
  readonly tableName: string;
  readonly columns: readonly string[];
  readonly references: PostgresForeignKeyInput['references'];
  declare readonly onDelete?: ReferentialAction;
  declare readonly onDeleteColumns?: readonly string[];
  declare readonly onUpdate?: ReferentialAction;

  constructor(input: PostgresForeignKeyInput) {
    super();
    if (
      input.name.length === 0 ||
      input.columns.length === 0 ||
      input.columns.length !== input.references.columns.length ||
      new Set(input.columns).size !== input.columns.length
    ) {
      throw postgresError(
        'CONTRACT.ARGUMENT_INVALID',
        'A foreign_key requires a name and equally sized, nonempty source and referenced column lists',
      );
    }
    const onDeleteColumns = normalizeForeignKeyDeleteColumns(input);
    this.name = input.name;
    this.namespaceId = input.namespaceId;
    this.tableName = input.tableName;
    this.columns = Object.freeze([...input.columns]);
    this.references = Object.freeze({
      ...input.references,
      columns: Object.freeze([...input.references.columns]),
    });
    if (input.onDelete !== undefined) this.onDelete = input.onDelete;
    if (onDeleteColumns !== undefined) this.onDeleteColumns = onDeleteColumns;
    if (input.onUpdate !== undefined) this.onUpdate = input.onUpdate;
    freezeNode(this);
  }

  static is(value: unknown): value is PostgresForeignKey {
    return (
      typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'foreign_key'
    );
  }
}
