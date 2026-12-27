import { ContractValidationError } from '@internal/contract/contract-validation-error';
import type { Contract } from '@internal/contract/types';
import { contributedSchemaIssues } from '@internal/framework-components/codec';
import { type IndexColumn, indexColumnName } from '@internal/sql-schema-ir/naming';
import { contractError } from './contract-errors';
import { accessMethodOf, type IndexTypeEntry, type IndexTypeRegistry } from './index-types';
import type { SqlStorage } from './types';

/**
 * The traits of the codec registered under an id, or `undefined` when the lookup does not know the
 * codec. The contract build refuses a column whose codec the lookup does not know before it checks
 * index types; here an unknown codec lacks every trait.
 */
export type CodecTraitsLookup = (codecId: string) => readonly string[] | undefined;

export function validateIndexTypes(
  contract: Contract<SqlStorage>,
  indexTypeRegistry: IndexTypeRegistry,
  codecTraits: CodecTraitsLookup,
): void {
  for (const [namespaceId, ns] of Object.entries(contract.storage.namespaces)) {
    for (const [tableName, table] of Object.entries(ns.entries.table ?? {})) {
      for (const index of table.indexes) {
        if (index.type === undefined) continue;
        const entry = indexTypeRegistry.get(index.type);
        if (entry === undefined) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" index "${index.name}" uses unregistered index type "${index.type}"`,
            'storage',
          );
        }
        const issues = contributedSchemaIssues(entry.options, index.options ?? {}, {
          description: `The options validator of index type "${index.type}"`,
          meta: { indexType: index.type },
        });
        if (issues !== undefined) {
          throw new ContractValidationError(
            `Namespace "${namespaceId}" table "${tableName}" index "${index.name}" has invalid options for type "${index.type}": ${issues.map((issue) => issue.message).join('\n')}`,
            'storage',
          );
        }
        assertColumnOrder(entry, index);
        assertColumnTraits(entry, index, table.columns, codecTraits);
      }
    }
  }
}

function assertColumnOrder(
  entry: IndexTypeEntry,
  index: { readonly name: string; readonly columns?: readonly IndexColumn[] | undefined },
): void {
  if (entry.ordered === true) return;
  const ordered = (index.columns ?? []).find((column) => typeof column !== 'string');
  if (ordered === undefined) return;
  const column = indexColumnName(ordered);
  throw contractError(
    'CONTRACT.INDEX_INVALID',
    `Index "${index.name}" of type "${entry.type}" orders the column "${column}", but an index of this type has no column order.`,
    {
      why: `An index of type "${entry.type}" is created with the access method "${accessMethodOf(entry)}", which has no column order, so the database would refuse the index.`,
      nextActions: [
        {
          kind: 'user-choice',
          label: `Remove the ordering from the column "${column}", use an ordered index type such as "btree", or leave out \`type\`.`,
        },
      ],
      meta: { indexType: entry.type, index: index.name, column },
    },
  );
}

function assertColumnTraits(
  entry: IndexTypeEntry,
  index: { readonly name: string; readonly columns?: readonly IndexColumn[] | undefined },
  columns: Readonly<Record<string, { readonly codecId: string }>>,
  codecTraits: CodecTraitsLookup,
): void {
  const required = entry.columnTraits ?? [];
  if (required.length === 0) return;
  for (const column of (index.columns ?? []).map(indexColumnName)) {
    const codecId = columns[column]?.codecId;
    if (codecId === undefined) continue;
    const traits = codecTraits(codecId);
    const missing = required.filter((trait) => traits?.includes(trait) !== true);
    if (missing.length === 0) continue;
    const missingList = missing.map((trait) => `"${trait}"`).join(', ');
    throw contractError(
      'CONTRACT.INDEX_INVALID',
      `Index "${index.name}" of type "${entry.type}" covers the column "${column}", stored as \`${codecId}\`, which lacks the trait ${missingList} the type requires.`,
      {
        why: `An index of type "${entry.type}" can only cover columns whose codec carries ${required.map((trait) => `"${trait}"`).join(', ')}.`,
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Index a column of a type this index type supports, or use another index type.',
          },
        ],
        meta: { indexType: entry.type, index: index.name, column, codecId, missingTraits: missing },
      },
    );
  }
}
