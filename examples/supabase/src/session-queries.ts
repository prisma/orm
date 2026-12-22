import type { SupabaseSchemasDb } from '@prisma/orm-extension-supabase/runtime';

type AalLevel = SupabaseSchemasDb['nativeEnums']['auth']['AalLevel']['Value'];

export async function readSessionAal(db: SupabaseSchemasDb, sessionId: string) {
  const rows = await db
    .query(
      db.sql.auth.sessions
        .select('id', 'aal')
        .where((f, fns) => fns.eq(f.id, sessionId))
        .build(),
    )
    .toArray();
  return rows[0];
}

export function findSessionsByAal(db: SupabaseSchemasDb, aal: AalLevel) {
  return db
    .query(
      db.sql.auth.sessions
        .select('id', 'aal')
        .where((f, fns) => fns.eq(f.aal, aal))
        .build(),
    )
    .toArray();
}
