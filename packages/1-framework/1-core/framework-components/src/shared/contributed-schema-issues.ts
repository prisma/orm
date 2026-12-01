import { structuredError } from '@internal/utils/structured-error';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/** A validator a pack contributes, in words, and the facts a refusal of it carries in its meta. */
export interface ValidatorDescription {
  readonly description: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

/**
 * The issues a validator a pack contributes, such as a data type's parameter schema or an index type's options, finds in `value`, or undefined when it accepts it. The pack can build it with another copy of arktype or another library, so it is asked only through its Standard Schema interface. A validator that answers asynchronously is a faulty contribution, refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`.
 */
export function contributedSchemaIssues(
  schema: StandardSchemaV1,
  value: unknown,
  validator: ValidatorDescription,
): readonly StandardSchemaV1.Issue[] | undefined {
  const result = schema['~standard'].validate(value);
  if (isThenable(result)) {
    ignoreRejectionOf(result);
    throw structuredError(
      'CONTRACT.PACK_CONTRIBUTION_INVALID',
      `${validator.description} is asynchronous; validators must be synchronous.`,
      { meta: { ...validator.meta, reason: 'validator-asynchronous' } },
    );
  }
  return result.issues;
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
