import type {
  RuntimeErrorEnvelope,
  TransactionEnded,
} from '@prisma/orm-postgres/components/runtime';

export function errorCategory(error: RuntimeErrorEnvelope) {
  return error.category;
}

export function transactionCopy(event: TransactionEnded) {
  return { ...event };
}
