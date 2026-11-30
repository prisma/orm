import {
  APP_SPACE_ID,
  DATABASE_POLICIES_META_KEY,
  type DatabaseConfigRecord,
} from '@internal/framework-components/control';

/**
 * The config of a fake database that records its policies in the application space's signature, as SQLite, MySQL and MongoDB do. The fakes keep the policies there so one map describes the whole database.
 */
export async function configOfAppSignature(
  signatures:
    | ReadonlyMap<string, { readonly meta?: Record<string, unknown> } | null>
    | Promise<ReadonlyMap<string, { readonly meta?: Record<string, unknown> } | null> | undefined>
    | undefined,
): Promise<DatabaseConfigRecord> {
  const read = await signatures;
  return { policies: read?.get(APP_SPACE_ID)?.meta?.[DATABASE_POLICIES_META_KEY] };
}
