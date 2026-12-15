import type { Client } from 'pg';

/** Lets the Supabase roles write through the dev database's change-capture trigger when streams are enabled. */
export async function grantDevDatabaseSchema(
  client: Client,
  roles: string | readonly string[] = ['anon', 'authenticated', 'service_role'],
): Promise<void> {
  const { rows } = await client.query<{ exists: boolean }>(
    "SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname = '_prisma_dev_wal') AS exists",
  );
  if (!rows[0]?.exists) return;
  const roleList = (typeof roles === 'string' ? roles.split(',').map((r) => r.trim()) : roles)
    .filter((r) => r.length > 0)
    .map((r) => client.escapeIdentifier(r))
    .join(', ');
  await client.query(`GRANT USAGE ON SCHEMA _prisma_dev_wal TO ${roleList}`);
  await client.query(`GRANT ALL ON ALL TABLES IN SCHEMA _prisma_dev_wal TO ${roleList}`);
  await client.query(`GRANT ALL ON ALL SEQUENCES IN SCHEMA _prisma_dev_wal TO ${roleList}`);
  await client.query(`GRANT EXECUTE ON FUNCTION _prisma_dev_wal.capture_event() TO ${roleList}`);
}
