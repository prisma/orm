import { type } from 'arktype';

export const migrationEntrySchema = type({
  name: 'string',
  hash: 'string',
  fromContract: 'string | null',
  toContract: 'string',
  operationCount: 'number',
  createdAt: 'string',
  refs: 'string[]',
  providedInvariants: 'string[]',
});

export type MigrationEntry = typeof migrationEntrySchema.infer;

export const contractRefSchema = type({
  hash: 'string',
  refs: 'string[]',
});

export type ContractRef = typeof contractRefSchema.infer;

export const successEnvelopeBaseSchema = type({
  ok: 'true',
  summary: 'string',
});

export type SuccessEnvelopeBase = typeof successEnvelopeBaseSchema.infer;

export const migrationSpaceListEntrySchema = type({
  space: 'string',
  migrations: migrationEntrySchema.array(),
});

export type MigrationSpaceListEntry = typeof migrationSpaceListEntrySchema.infer;

export const migrationListResultSchema = successEnvelopeBaseSchema.and(
  type({
    spaces: migrationSpaceListEntrySchema.array(),
  }),
);

export type MigrationListResult = typeof migrationListResultSchema.infer;

export const graphMigrationSchema = type({
  name: 'string',
  hash: 'string',
  fromContract: 'string | null',
  toContract: 'string',
});

export type GraphMigration = typeof graphMigrationSchema.infer;

export const migrationSpaceGraphEntrySchema = type({
  space: 'string',
  contracts: contractRefSchema.array(),
  migrations: graphMigrationSchema.array(),
});

export type MigrationSpaceGraphEntry = typeof migrationSpaceGraphEntrySchema.infer;

/**
 * The engine's `NextAction`, restated as the published shape of this CLI's own
 * `--json` documents. It is not imported from the engine because these schemas
 * ARE the wire contract — a change here is a change users see. The engine's
 * plural `commands` form is absent because nothing here emits one.
 */
export const nextActionSchema = type({
  kind: '"run-command" | "open-url" | "user-choice" | "edit-file" | "done"',
  label: 'string',
  'command?': 'string',
  'url?': 'string',
  'reason?': 'string',
});

export type NextActionJson = typeof nextActionSchema.infer;

export const checkFailureSchema = type({
  space: 'string',
  code: 'string',
  where: 'string',
  why: 'string',
  nextActions: nextActionSchema.array(),
});

export type CheckFailure = typeof checkFailureSchema.infer;

export const migrationCheckResultSchema = type({
  ok: 'boolean',
  failures: checkFailureSchema.array(),
  summary: 'string',
});

export type MigrationCheckResult = typeof migrationCheckResultSchema.infer;
