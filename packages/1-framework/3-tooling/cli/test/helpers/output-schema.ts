import type { Envelope } from '@prisma/cli-engine';
import { type } from 'arktype';
import { ormOutputTypes } from '../../src/orm/output/registry';

/**
 * The `result` of a `--json` run, after checking it against the command's published result schema. A field the
 * schema does not declare fails the check, so a result cannot carry data its schema leaves out.
 */
export function resultMatchingOutputSchema(
  commandPath: string,
  envelope: Envelope | undefined,
): unknown {
  if (envelope === undefined || !envelope.ok) {
    throw new Error(`${commandPath} did not settle as a successful envelope`);
  }
  const outputType = ormOutputTypes[commandPath];
  if (outputType === undefined) {
    throw new Error(`${commandPath} has no result type in ormOutputTypes`);
  }
  const checked = outputType.onDeepUndeclaredKey('reject')(envelope.result);
  if (checked instanceof type.errors) {
    throw new Error(`${commandPath}'s result does not match its schema:\n${checked.summary}`);
  }
  return envelope.result;
}
