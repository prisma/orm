import type { Contract, ControlPolicy } from '@internal/contract/types';
import { governingControlPolicy } from '@internal/contract/types';
import { issueOutcome, type SchemaDiffIssue } from '@internal/framework-components/control';
import { elementCoordinates, entityAt } from '@internal/framework-components/ir';

/** The control policies of the declared objects that hold what the issue is about: more than one when objects of several kinds have the name. */
function policiesOver(issue: SchemaDiffIssue, contract: Contract): readonly ControlPolicy[] {
  const { storage, defaultControlPolicy } = contract;
  const holding = [...elementCoordinates(storage)].flatMap((coordinate) => {
    const at = issue.path.indexOf(coordinate.entityName);
    if (at < 0) return [];
    const namespace = issue.path[at - 1];
    const elsewhere =
      namespace !== undefined &&
      namespace !== coordinate.namespaceId &&
      Object.hasOwn(storage.namespaces, namespace);
    if (elsewhere) return [];
    const entity = entityAt<{ readonly control?: ControlPolicy }>(storage, coordinate);
    return [{ at, explicitNodeControlPolicy: entity?.control }];
  });
  const outermost = Math.min(...holding.map(({ at }) => at));
  return holding
    .filter(({ at }) => at === outermost)
    .map((entity) => governingControlPolicy(entity, defaultControlPolicy));
}

/**
 * The differences of the application's contract that `db update` settles by deleting something: what only the database has, unless the control policy of the object that holds it keeps `db update` from changing it. Not for an extension's contract, whose objects `db update` changes only by the extension's own migrations.
 *
 * A warning can also name a whole object that the contract of another space declares. So with other spaces, a warning about an object that this contract doesn't declare is left out.
 */
export function deletedByDbUpdate(inputs: {
  readonly contract: Contract;
  readonly onlySpace: boolean;
  readonly issues: readonly SchemaDiffIssue[];
  readonly warnings: readonly SchemaDiffIssue[];
}): { readonly issues: readonly SchemaDiffIssue[]; readonly warnings: readonly SchemaDiffIssue[] } {
  const { contract, onlySpace } = inputs;
  const deletes = (issue: SchemaDiffIssue, undeclared: boolean) => {
    if (issueOutcome(issue) !== 'not-expected') return false;
    const policies = policiesOver(issue, contract);
    return policies.length === 0
      ? undeclared && governingControlPolicy(undefined, contract.defaultControlPolicy) === 'managed'
      : policies.includes('managed');
  };
  return {
    issues: inputs.issues.filter((issue) => deletes(issue, true)),
    warnings: inputs.warnings.filter((issue) => deletes(issue, onlySpace)),
  };
}
