import type { ColumnDefault } from '@prisma/orm-postgres/contract-builder';

declare const columnDefault: ColumnDefault;

export const kind = columnDefault.kind;

export const tagged = { kind: columnDefault.kind, kinds: [columnDefault.kind] };

export function laterDefault(value: ColumnDefault) {
  switch (value.kind) {
    case 'literal':
    case 'function':
      return undefined;
    default:
      return value;
  }
}
