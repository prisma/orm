import type { ScalarFieldBuilder } from '@internal/sql-contract-ts/contract-builder';
import type { PostgresForeignKeyInput } from '@internal/target-postgres/types';

export interface ForeignKeyTargetModel {
  readonly stageOne: {
    readonly modelName?: string;
    readonly namespace?: string | undefined;
    readonly fields: Record<string, ScalarFieldBuilder>;
  };
}

export interface ForeignKeyHandle {
  readonly entityKind: 'foreign_key';
  readonly refs: { readonly source: ForeignKeyTargetModel; readonly target: ForeignKeyTargetModel };
  readonly name: string;
  readonly columns: readonly string[];
  readonly references: readonly string[];
  readonly onDelete?: PostgresForeignKeyInput['onDelete'];
  readonly onDeleteColumns?: readonly string[];
  readonly onUpdate?: PostgresForeignKeyInput['onUpdate'];
}

/** Declare a physical PostgreSQL foreign key in defineContract's entities list. Column names are physical storage names; onDeleteColumns optionally restricts SetNull/SetDefault. */
export function foreignKey(
  source: ForeignKeyTargetModel,
  target: ForeignKeyTargetModel,
  options: Omit<ForeignKeyHandle, 'entityKind' | 'refs'>,
): ForeignKeyHandle {
  return Object.freeze({
    ...options,
    entityKind: 'foreign_key',
    refs: Object.freeze({ source, target }),
  });
}
