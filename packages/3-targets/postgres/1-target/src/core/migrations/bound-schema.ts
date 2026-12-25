import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { qualifyName, quoteIdentifier } from '../sql-utils';

/**
 * Maps a planner schema name to the contract-free DDL builder's optional
 * `schema` field: the unbound sentinel becomes `undefined` (the builder omits
 * the schema qualifier), every other name passes through.
 */
export function boundSchema(schemaName: string): string | undefined {
  return schemaName === UNBOUND_NAMESPACE_ID ? undefined : schemaName;
}

/** The name of a relation as SQL writes it: without a schema in the unbound namespace. */
export function sqlNameOf(schemaName: string, name: string): string {
  const schema = boundSchema(schemaName);
  return schema === undefined ? quoteIdentifier(name) : qualifyName(schema, name);
}
