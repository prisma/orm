import { InvariantError, isInvariantError } from '@prisma/orm-framework/utils/invariant-error';
import type { LoweredPreparedStatement } from '@prisma/orm-postgres/family-runtime';
import type { SupabaseSchemasDb } from '@prisma/orm-extension-supabase/runtime';

export function rethrow(error: unknown): never {
  if (isInvariantError(error)) throw error;
  if (typeof error === 'object' && error !== null && 'isPrismaInvariantError' in error) throw error;
  throw new InvariantError('unexpected failure');
}

export type Statement = LoweredPreparedStatement;
export type Admin = SupabaseSchemasDb;

export function describe(error: Error): string {
  switch (error.name) {
    case 'InvariantError':
      return 'a bug in Prisma';
    default:
      return error.message;
  }
}
