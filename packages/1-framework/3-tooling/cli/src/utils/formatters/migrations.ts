import type {
  DatabasePolicyDifference,
  LeftoverSignature,
  LeftoverSignatureNotRemoved,
  MigrationSubjectJson,
  OperationPreview,
} from '@internal/framework-components/control';
import type { ChangedStorageEntity } from '../../control-api/operations/changed-storage-entities';
import type { AppliedStatementReport } from '../../control-api/statements/report-applied-statements';
import type { TemporaryValueReport } from '../../control-api/statements/temporary-values';
import type { PerSpaceExecutionEntry } from '../../control-api/types';
import type { DataProtectionKey } from '../policy-settings';

/**
 * Render a single statement of an `OperationPreview` for the human-readable
 * preview block. SQL statements get a trailing `;` if missing so the rendered
 * preview is byte-identical to the legacy `string[]`-based renderer for SQL
 * targets. Other languages (`'mongodb-shell'`) render verbatim.
 */
export function renderPreviewStatement(text: string, language: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (language === 'sql') {
    return trimmed.endsWith(';') ? trimmed : `${trimmed};`;
  }
  return trimmed;
}

/**
 * Choose the header label for a preview block. SQL-only previews keep the
 * legacy `DDL preview` label so the rendered output is byte-identical to the
 * pre-aggregate SQL CLI; previews from any other family — or a mix that
 * includes any non-SQL language — use the family-agnostic `Operation preview`
 * label.
 *
 * An empty `statements` array deliberately renders as `Operation preview`
 * rather than `DDL preview`: `Array.prototype.every` is vacuously true for
 * empty arrays, but we have no evidence the preview is SQL-only when no
 * statements are present, so the family-agnostic label is the safer default.
 */
export function previewBlockHeader(preview: {
  readonly statements: readonly { readonly language: string }[];
}): string {
  const allSql =
    preview.statements.length > 0 && preview.statements.every((s) => s.language === 'sql');
  return allSql ? 'DDL preview' : 'Operation preview';
}

// ============================================================================
// Migration Command Output Formatters (shared by db init and db update)
// ============================================================================

/**
 * Shared CLI output type for migration commands (db init, db update).
 */
/** An operation of a plan, by its position in `plan.operations`, and its subject. */
export interface PlannedSubjectJson {
  readonly operationIndex: number;
  readonly subject: MigrationSubjectJson;
  /** The subject as the apply's question writes it, and as `--delete` or `--allow` takes it. */
  readonly text: string;
  /** Whether a `--delete` or `--allow` the dry run was given answers this question. */
  readonly answered: boolean;
  /** The statement that answers it, when one does, such as `{ verb: 'delete', text: 'billing' }`. */
  readonly answeredBy?: { readonly verb: 'delete' | 'allow'; readonly text: string };
  /** The subject's namespace when the destination removed it: `--delete` of it answers the question. */
  readonly removedNamespace?: string;
  /** How the operation loses the subject's data, in a data-loss entry; absent when the operation does not say. */
  readonly loss?: string;
}

/** A namespace the plan removes, as a dry run lists it, with the `--delete` given for it, if any. */
export interface RemovedNamespaceJson {
  readonly namespaceId: string;
  readonly answeredBy?: { readonly verb: 'delete'; readonly text: string };
}

export interface MigrationCommandResult {
  readonly mode: 'plan' | 'apply';
  readonly plan: {
    readonly destination: {
      readonly storageHash: string;
      readonly profileHash?: string;
    };
    readonly operations: readonly {
      readonly id: string;
      readonly label: string;
      readonly operationClass: string;
    }[];
    /**
     * Family-agnostic textual preview of the planned operations. Replaces the
     * previous `sql?: readonly string[]`. Consumers should read
     * `plan.preview?.statements`.
     */
    readonly preview?: OperationPreview;
  };
  readonly execution?: {
    readonly operationsPlanned: number;
    readonly operationsExecuted: number;
  };
  readonly signature?: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  /** The settings the run recorded as the database's policies, with the values they replaced. */
  readonly databasePoliciesUpdated?: readonly DatabasePolicyDifference[];
  /**
   * Per-space execution breakdown in canonical schedule order
   * (extensions alphabetically, then app). Surfaces per-space signatures
   * and the ops grouped by space, so the CLI summary can name which
   * space each op and signature belongs to instead of flattening them
   * into a single ambiguous list. See {@link PerSpaceExecutionEntry}.
   */
  readonly perSpace?: ReadonlyArray<PerSpaceExecutionEntry>;
  /** `db update` only: the storage entities that changed, when it signed the database with a changed contract and ran no operation. */
  readonly changedStorageEntities?: readonly ChangedStorageEntity[];
  /** `db update` only: the statements the plan applied, in order; empty when none were given. */
  readonly appliedStatements?: readonly AppliedStatementReport[];
  /** `db update` only: the new required fields whose existing rows get a temporary value. */
  readonly temporaryValues?: readonly TemporaryValueReport[];
  /** `db update --dry-run` only: the operations an apply would ask about because they lose data. */
  readonly dataLoss?: readonly PlannedSubjectJson[];
  /** `db update --dry-run` only: the operations an apply would ask about because they change access. */
  readonly accessChanges?: readonly PlannedSubjectJson[];
  /** `db update` only: the data protection settings at their `permitted` level, so an apply asks nothing about the operations they cover. */
  readonly permitted?: readonly DataProtectionKey[];
  /** `db update --dry-run` only: the namespaces the plan removes, each answered by a `--delete` of it. */
  readonly removedNamespaces?: readonly RemovedNamespaceJson[];
  /** `db update --dry-run` only: the namespaces the destination adds, which a rename of a removed one may name. */
  readonly addedNamespaces?: readonly string[];
  /** `mode: 'apply'` only: the signatures of spaces the project no longer has that the run removed. */
  readonly removedSignatures?: readonly LeftoverSignature[];
  /** `mode: 'apply'` only: the signatures of spaces the project no longer has that the run was to remove and did not. */
  readonly signaturesNotRemoved?: readonly LeftoverSignatureNotRemoved[];
  /** `mode: 'plan'` only: the signatures of spaces the project no longer has that an apply would remove. */
  readonly signaturesToRemove?: readonly LeftoverSignature[];
  readonly advancedRef?: { readonly name: string; readonly hash: string } | null;
  readonly plannedAdvanceRef?: { readonly name: string; readonly hash: string } | null;
  /** The run's one-line outcome, for people. */
  readonly summary: string;
}
