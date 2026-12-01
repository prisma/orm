import type { PslExtensionBlock } from '@internal/framework-components/psl-ast';
import { escapePslString } from '@internal/sql-contract/data-type-support';
import type { PostgresForeignKey } from '../postgres-foreign-key';
import { SYNTHETIC_SPAN } from './psl-literals';

const ACTIONS = {
  noAction: 'NoAction',
  restrict: 'Restrict',
  cascade: 'Cascade',
  setNull: 'SetNull',
  setDefault: 'SetDefault',
} as const;

export function foreignKeyBlockHead(table: string, name: string, used: Set<string>): string {
  const prefix = `fk_${table}_${name}`.replace(/[^\p{L}\p{N}_]+/gu, '_');
  let head = prefix;
  for (let suffix = 2; used.has(head); suffix += 1) head = `${prefix}_${suffix}`;
  used.add(head);
  return head;
}

export function buildForeignKeyBlock(
  head: string,
  foreignKey: PostgresForeignKey,
  source: string,
  target: string,
): PslExtensionBlock {
  const value = (expression: string) => ({ expression, span: SYNTHETIC_SPAN });
  const columns = (names: readonly string[]) =>
    `[${names.map((name) => `"${escapePslString(name)}"`).join(', ')}]`;
  return {
    kind: 'foreign_key',
    keyword: 'foreign_key',
    name: head,
    parameters: {
      source: value(source),
      target: value(target),
      columns: value(columns(foreignKey.columns)),
      references: value(columns(foreignKey.references.columns)),
      ...(foreignKey.onDelete === undefined
        ? {}
        : { onDelete: value(ACTIONS[foreignKey.onDelete]) }),
      ...(foreignKey.onDeleteColumns === undefined
        ? {}
        : { onDeleteColumns: value(columns(foreignKey.onDeleteColumns)) }),
      ...(foreignKey.onUpdate === undefined
        ? {}
        : { onUpdate: value(ACTIONS[foreignKey.onUpdate]) }),
    },
    blockAttributes: [
      {
        name: 'map',
        args: [
          {
            kind: 'positional',
            value: `"${escapePslString(foreignKey.name)}"`,
            span: SYNTHETIC_SPAN,
          },
        ],
        span: SYNTHETIC_SPAN,
      },
    ],
    span: SYNTHETIC_SPAN,
  };
}
