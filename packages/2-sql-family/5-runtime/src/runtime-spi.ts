import type { ExecutionPlan } from '@internal/framework-components/runtime';
import type { ContractSignatureReadResult, SqlQueryable } from '@internal/sql-relational-core/ast';
import type { NonExhaustive } from '@internal/utils/types';

/**
 * Reader of the SQL contract signature. SQL runtimes call `readSignature` on the driver before their first use of the database (unless `verifyContractSignature` is false). The adapter owns the full signature-read flow — probing for storage, issuing the read, decoding the row — and returns a tagged result so callers can distinguish "signature storage missing", "no row for this space", and "present".
 */
export interface ContractSignatureReader {
  readSignature(queryable: SqlQueryable): Promise<ContractSignatureReadResult>;
}

/**
 * SQL family adapter SPI consumed by `SqlRuntimeBase`. Encapsulates the
 * runtime contract, signature reader, and plan validation logic so the
 * runtime can be unit-tested without a concrete SQL adapter profile.
 *
 * Implemented by `SqlFamilyAdapter` for production and by mock classes
 * in tests.
 */
export interface RuntimeFamilyAdapter<TContract = unknown> {
  readonly contract: TContract;
  readonly signatureReader: ContractSignatureReader;
  validatePlan(plan: ExecutionPlan, contract: TContract): void;
}

/**
 * Controls whether the runtime reads and checks the contract signature row on first use.
 *
 * - `'onFirstUse'` (default when omitted): the signature is read through the driver once per runtime lifetime, before the runtime's first use of the database: its first statement, or a connection taken to hold by `connection()`, a transaction or a subclass's raw connection, whichever comes first. Any hash mismatch or absent signature, and a signature that cannot be read or decoded, emits a structured `warn`-level log through the runtime's {@link RuntimeLog} and the work proceeds; a `warn` that throws is ignored. A read that cannot reach the database (a `SqlConnectionError`, `DRIVER.NOT_CONNECTED` or `DRIVER.CONNECTION_FAILED`) is the one exception: every call waiting on it rejects with that driver error, nothing is logged, and the next call reads again. Otherwise the check runs once whatever its outcome; later calls skip the signature reader entirely.
 * - `false`: the signature reader is never invoked. No log line is emitted. Use this to opt out of
 *   the diagnostic entirely (e.g. during a known deploy-skew window).
 *
 * A SQL runtime checks its stack against the contract when it is created (`CONTRACT.CAPABILITIES_NOT_PROVIDED`) and reports that through the same setting: `false` turns that warning off too.
 *
 * The string-or-false shape is forward-compatible: future modes such as `'startup'` (eager check
 * inside the wrapper `connect()` step) can be added as additive union members without an API break.
 * `true` is intentionally not permitted — modes are always named.
 *
 * Default-on so contract drift surfaces by default — teams who never thought to enable the diagnostic
 * still see the warning when something goes wrong.
 */
export type VerifyContractSignatureOption = 'onFirstUse' | false;

export type TelemetryOutcome = NonExhaustive<'success' | 'runtime-error'>;

export interface RuntimeTelemetryEvent {
  readonly lane: string;
  readonly target: string;
  readonly fingerprint: string;
  readonly outcome: TelemetryOutcome;
  readonly durationMs?: number;
}
