import type { StructuredError, StructuredErrorOptions } from '@internal/utils/structured-error';
import { structuredError } from '@internal/utils/structured-error';

export type OrmCode = `ORM.${OrmSubcode}`;

type OrmSubcode =
  | 'ARGUMENT_INVALID'
  | 'MODEL_UNKNOWN'
  | 'MUTATION_DATA_MISSING'
  | 'OPERATION_UNSUPPORTED';

export function ormError(
  code: OrmCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}

/** The message for a root name the contract does not have. A root is a model's name on the ORM client, such as `users` in `db.orm.users`. */
export function unknownRootMessage(
  call: string,
  rootName: string,
  roots: Readonly<Record<string, unknown>>,
): string {
  return `${call}: the contract has no root "${rootName}". A root is a model's name on the ORM client, such as "users" in db.orm.users. Roots: ${Object.keys(roots).join(', ')}`;
}
