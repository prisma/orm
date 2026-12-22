import { InternalError, isInternalError } from '@prisma/orm-framework/utils/internal-error';
import type { PreparedStatementInternals } from '@prisma/orm-postgres/family-runtime';
import type { SupabaseInternalDb } from '@prisma/orm-extension-supabase/runtime';

export function rethrow(error: unknown): never {
  if (isInternalError(error)) throw error;
  if (typeof error === 'object' && error !== null && 'isPrismaInternalError' in error) throw error;
  throw new InternalError('unexpected failure');
}

export type Statement = PreparedStatementInternals;
export type Admin = SupabaseInternalDb;

export function describe(error: Error): string {
  switch (error.name) {
    case 'InternalError':
      return 'a bug in Prisma';
    default:
      return error.message;
  }
}
