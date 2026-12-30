export function explain(error: { code: string; violations?: { kind: string }[] }): string {
  if (error.code === 'CONTRACT.MARKER_MISSING') return 'The database is not signed.';
  if (error.code === 'MIGRATION.MARKER_MISMATCH') return 'The database left the migration graph.';
  if (error.code === 'MIGRATION.MARKER_NOT_IN_HISTORY') return 'The database left the migration graph.';
  if (error.code === 'MIGRATION.MARKER_CAS_FAILURE') return 'Another process changed the database.';
  if (error.code === 'CONTRACT.MARKER_REQUIRED') return 'Sign the database first.';
  if (error.violations?.some((violation) => violation.kind === 'orphanMarker')) return 'An extension was removed.';
  return error.code;
}
