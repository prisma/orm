import { InvariantError } from '@internal/utils/invariant-error';

const CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*\.[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/**
 * A planner conflict's `kind`, which its target writes as the documented code of the conflict's situation. A kind that
 * is not such a code is a bug in the target, `targetId` as the config names it.
 */
export function plannerConflictCode(
  kind: string,
  targetId: string,
  role: 'warning' | 'refusal',
): `${string}.${string}` {
  if (!isCode(kind)) {
    throw new InvariantError(
      `The migration planner of the ${JSON.stringify(targetId)} target raised a ${role} whose kind, ${JSON.stringify(kind)}, is not a documented code such as MIGRATION.STATEMENT_REFUSED. Report it to the maintainers of the package that provides that target.`,
    );
  }
  return kind;
}

function isCode(kind: string): kind is `${string}.${string}` {
  return CODE.test(kind);
}
