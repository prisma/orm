import type { StandardSchemaV1 } from '@standard-schema/spec';
import { contractError } from './contract-errors';

/** The validator, in words, and the facts a refusal of it carries in its meta. */
export interface ValidatorDescription {
  readonly description: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

/**
 * The messages of the problems `schema` finds in `value`, or undefined when it accepts it. A validator an extension hands over can be built by another copy of arktype, whose errors are not instances of this copy's classes, so it is asked through its Standard Schema interface.
 */
export function standardSchemaProblems(
  schema: StandardSchemaV1,
  value: unknown,
  validator: ValidatorDescription,
): readonly string[] | undefined {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    ignoreRejectionOf(result);
    throw contractError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `${validator.description} is asynchronous; validators must be synchronous.`,
      { meta: { ...validator.meta, reason: 'validator-asynchronous' } },
    );
  }
  return result.issues?.map((issue) => issue.message);
}

/** A promise from any realm, or another thenable: `instanceof Promise` is false for a promise made in another `node:vm` context. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, 'then') === 'function'
  );
}

/** Handles the rejection of a result that is refused for being asynchronous, so it cannot surface as an unhandled rejection. */
function ignoreRejectionOf(result: PromiseLike<unknown>): void {
  Promise.resolve(result).catch(() => undefined);
}
