import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import { issueOutcome } from '@internal/framework-components/control';
import { RelationalSchemaNodeKind } from '@internal/sql-schema-ir/types';

function nodeKindOf(issue: SchemaDiffIssue): string | undefined {
  return (issue.expected ?? issue.actual)?.nodeKind;
}

/** Whether an issue is about a view or one of its columns. */
export function isViewIssue(issue: SchemaDiffIssue): boolean {
  const nodeKind = nodeKindOf(issue);
  return (
    nodeKind === RelationalSchemaNodeKind.view || nodeKind === RelationalSchemaNodeKind.viewColumn
  );
}

/**
 * All of `issues` but those about views that verification doesn't report; issues about anything else pass through. Left out are a view or a view's column that the contract doesn't declare, whatever the strictness, and the columns of a view that is itself missing or is no view in the database.
 */
export function withoutUnreportedViewIssues<TNode extends DiffableNode>(
  issues: readonly SchemaDiffIssue<TNode>[],
): readonly SchemaDiffIssue<TNode>[] {
  const pathKey = (path: readonly string[]) => JSON.stringify(path);
  const views = new Set(
    issues
      .filter((issue) => nodeKindOf(issue) === RelationalSchemaNodeKind.view)
      .map((issue) => pathKey(issue.path)),
  );
  return issues.filter((issue) => {
    if (!isViewIssue(issue)) return true;
    if (issueOutcome(issue) === 'not-expected') return false;
    return (
      nodeKindOf(issue) === RelationalSchemaNodeKind.view ||
      !views.has(pathKey(issue.path.slice(0, -1)))
    );
  });
}
