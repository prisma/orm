import { runtimeError } from '@internal/framework-components/runtime';
import type { ContractCodecRegistry, SqlCodecCallContext } from '@internal/sql-relational-core/ast';
import { encodeParamsWithMetadata } from '../codecs/encoding';
import type { LoweredPreparedStatement } from './prepared-statement';

/**
 * Resolve a PreparedStatement's slot order to the unencoded values it
 * will carry into encode. Literal slots come from the lowered AST;
 * bind slots are looked up by name on `userParams`. A user param that is
 * missing or `undefined` surfaces `RUNTIME.PREPARE_MISSING_PARAM` so the
 * caller cannot silently bind `undefined`.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function undefinedParam(name: string) {
  return Object.assign(
    runtimeError(
      'RUNTIME.PREPARE_MISSING_PARAM',
      `Prepared statement parameter '${name}' is undefined`,
      { name, problem: 'undefined-param-value' },
    ),
    {
      why: 'A parameter bound to undefined has no value to send: a write would store NULL without being asked to, and a filter would match no row, or rows the statement does not name.',
      fix: `Pass a value for '${name}'. If it is a value to write, pass null to store no value. If it is a value in a filter, null compares with NULL and matches no row: prepare a second statement without the parameter, and run that one when there is no value.`,
    },
  );
}

export function resolvePreparedSlotValues(
  ps: LoweredPreparedStatement,
  userParams: unknown,
): unknown[] {
  if (!isRecord(userParams)) {
    throw runtimeError(
      'RUNTIME.PREPARE_MISSING_PARAM',
      'Prepared statement parameters must be an object',
    );
  }
  return ps.slots.map((slot) => {
    if (slot.kind === 'literal') return slot.value;
    if (!Object.hasOwn(userParams, slot.name)) {
      throw runtimeError(
        'RUNTIME.PREPARE_MISSING_PARAM',
        `Prepared statement query is missing parameter '${slot.name}'`,
        { name: slot.name },
      );
    }
    const value = userParams[slot.name];
    if (value === undefined) throw undefinedParam(slot.name);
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
