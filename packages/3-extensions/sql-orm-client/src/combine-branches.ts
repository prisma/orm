import type { FutureCase } from '@internal/utils/types';
import { ormError } from './orm-errors';
import type { IncludeCombineBranch, IncludeRowsBranch, IncludeScalarBranch } from './types';

/** The branches of a `combine()` include, each of a kind this version reads; any other is refused. */
export function combineBranchEntries(
  branches: Readonly<Record<string, IncludeCombineBranch>>,
): readonly (readonly [string, IncludeRowsBranch | IncludeScalarBranch])[] {
  return Object.entries(branches).map(([name, branch]) => {
    if (branch.kind === 'rows' || branch.kind === 'scalar') return [name, branch] as const;
    const later: FutureCase = branch.kind;
    throw ormError(
      'ORM.INCLUDE_INVALID',
      `include().combine() branch "${name}" is of kind "${later}", which this version does not read`,
      { meta: { branch: name } },
    );
  });
}
