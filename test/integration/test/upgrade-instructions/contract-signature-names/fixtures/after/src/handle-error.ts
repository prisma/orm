export function explain(error: { code: string; violations?: { kind: string }[] }): string {
  if (error.code === 'CONTRACT.SIGNATURE_MISSING') return 'The database is not signed.';
  if (error.code === 'MIGRATION.SIGNATURE_NOT_IN_GRAPH') return 'The database left the migration graph.';
  if (error.code === 'MIGRATION.SIGNATURE_NOT_IN_GRAPH') return 'The database left the migration graph.';
  if (error.code === 'MIGRATION.CONCURRENT_CHANGE') return 'Another process changed the database.';
  if (error.code === 'CONTRACT.MARKER_REQUIRED') return 'Sign the database first.';
  if (error.violations?.some((violation) => violation.kind === 'orphanSignature')) return 'An extension was removed.';
  return error.code;
}
