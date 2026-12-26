import type {
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';

/** The result, with an explanation on each issue that reports a collection as missing which the database has: introspection left it out and named it in `unreadCollections`. */
export function explainUnreadCollections(
  result: VerifyDatabaseSchemaResult,
  unreadCollections: readonly string[],
  explain: (collection: string) => string | undefined,
): VerifyDatabaseSchemaResult {
  const explained = (issue: SchemaDiffIssue): SchemaDiffIssue => {
    const [collection, ...rest] = issue.path;
    const isUnread =
      collection !== undefined &&
      rest.length === 0 &&
      issue.actual === undefined &&
      unreadCollections.includes(collection);
    const text = isUnread ? explain(collection) : undefined;
    return text === undefined ? issue : { ...issue, explanation: { cause: 'differs', text } };
  };
  const { warnings } = result.schema;
  return {
    ...result,
    schema: {
      ...result.schema,
      issues: result.schema.issues.map(explained),
      ...ifDefined('warnings', warnings && { ...warnings, issues: warnings.issues.map(explained) }),
    },
  };
}
