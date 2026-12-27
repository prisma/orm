import type { ContractCodecRegistry, SqlCodecCallContext } from '@internal/sql-relational-core/ast';
import { structuredError } from '@internal/utils/structured-error';
import { encodeParamsWithMetadata } from '../codecs/encoding';
import type { LoweredPreparedStatement } from './prepared-statement';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const optionalFilter =
  'null is a value, not "no filter": it never removes the condition. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value.';

/**
 * Resolve a PreparedStatement's slot order to the unencoded values it will carry into encode. Literal slots come from the lowered AST; bind slots are looked up by name on `userParams`. A user param that is missing or `undefined` surfaces `RUNTIME.PREPARE_MISSING_PARAM`, because an `undefined` would otherwise be sent as `NULL`.
 */
export function resolvePreparedSlotValues(
  ps: LoweredPreparedStatement,
  userParams: unknown,
): unknown[] {
  if (!isRecord(userParams)) {
    throw structuredError(
      'RUNTIME.PREPARE_MISSING_PARAM',
      'Prepared statement parameters must be an object',
      {
        why: 'A prepared statement looks its parameters up by name.',
        nextActions: [
          {
            kind: 'user-choice',
            label: 'Pass an object with a value for each declared parameter.',
          },
        ],
      },
    );
  }
  return ps.slots.map((slot) => {
    if (slot.kind === 'literal') return slot.value;
    const { name } = slot;
    if (!Object.hasOwn(userParams, name)) {
      throw structuredError(
        'RUNTIME.PREPARE_MISSING_PARAM',
        `Prepared statement query is missing parameter '${name}'`,
        {
          why: 'Every declared parameter needs a value when the statement runs.',
          nextActions: [
            {
              kind: 'user-choice',
              label: `Pass a value for '${name}'. To write no value, pass null. ${optionalFilter}`,
            },
          ],
          meta: { name },
        },
      );
    }
    const value = userParams[name];
    if (value === undefined) {
      throw structuredError(
        'RUNTIME.PREPARE_MISSING_PARAM',
        `Prepared statement parameter '${name}' is undefined`,
        {
          why: 'A parameter bound to undefined has no value to send: a write would store NULL without being asked to, and a filter would match rows the statement does not name, or none.',
          nextActions: [
            {
              kind: 'user-choice',
              label: `Pass a value for '${name}'. To write no value, pass null. ${optionalFilter}`,
            },
          ],
          meta: { name, problem: 'undefined-param-value' },
        },
      );
    }
    return value;
  });
}

export async function encodePreparedParams(
  ps: LoweredPreparedStatement,
  userParams: unknown,
  ctx: SqlCodecCallContext,
  contractCodecs?: ContractCodecRegistry,
): Promise<readonly unknown[]> {
  const resolved = resolvePreparedSlotValues(ps, userParams);
  return encodeParamsWithMetadata(resolved, ps.paramMetadata, ctx, contractCodecs);
}
