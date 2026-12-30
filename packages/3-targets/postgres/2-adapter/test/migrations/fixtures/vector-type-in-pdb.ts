import type { PostgresControlDriver } from './runner-fixtures';

/** Creates a base type `pdb.vector(n)`, as ParadeDB does beside pgvector's `vector(n)`. It stores text of at most `n` characters, through the functions behind `varchar`. */
export async function createVectorTypeInPdb(driver: PostgresControlDriver): Promise<void> {
  for (const statement of [
    'DROP SCHEMA IF EXISTS pdb CASCADE',
    'CREATE SCHEMA pdb',
    'CREATE TYPE pdb.vector',
    `CREATE FUNCTION pdb.vector_in(cstring, oid, integer) RETURNS pdb.vector AS 'varcharin' LANGUAGE internal IMMUTABLE STRICT`,
    `CREATE FUNCTION pdb.vector_out(pdb.vector) RETURNS cstring AS 'varcharout' LANGUAGE internal IMMUTABLE STRICT`,
    'CREATE TYPE pdb.vector (INPUT = pdb.vector_in, OUTPUT = pdb.vector_out, TYPMOD_IN = varchartypmodin, TYPMOD_OUT = varchartypmodout, LIKE = pg_catalog.varchar)',
  ]) {
    await driver.query(statement);
  }
}
