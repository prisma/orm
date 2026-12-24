/**
 * SQL relational schema-diff exports.
 *
 * The generic node differ (`buildPostgresPlanDiff` / `buildSqlitePlanDiff`)
 * drives both plan and verify over the trees as derived — no pre-diff
 * transformation. This module surfaces the verify-verdict machinery. Pure —
 * no database connection required.
 */

export type { VerifySqlSchemaByDiffInput } from '../core/diff/schema-verify';
export {
  classifyDiffSubjectGranularity,
  verifySqlSchemaByDiff,
} from '../core/diff/schema-verify';
export { isViewIssue, withoutUnreportedViewIssues } from '../core/diff/view-issues';
