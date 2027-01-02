import type {
  MismatchExplanation,
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import type { FutureCase } from '@internal/utils/types';
import { type } from 'arktype';
import type { KnownDbSignSpaceOutcome } from '../../control-api/operations/db-sign';
import type { DbVerifyMode } from '../../control-api/types';
import {
  everyValueOf,
  type KnownCases,
  leftoverSignatureOutput,
  openSet,
  signatureNotRemovedOutput,
  targetOutput,
} from './shapes';

const MISMATCH_CAUSES = everyValueOf<KnownCases<MismatchExplanation['cause']>>()([
  'differs',
  'possibly-equivalent',
  'in-progress',
  'database-capabilities-not-provided',
]);

const VERIFY_MODES = everyValueOf<DbVerifyMode>()(['full', 'signature-only', 'schema-only']);

const hashesOutput = type({ storageHash: 'string', 'profileHash?': 'string' });

/** Where the live schema differs from a contract. `expected` and `actual` are the database family's own nodes. */
const schemaIssueOutput = type({
  path: 'string[]',
  'expected?': type('object').describe(
    "The node the contract expects, in the database family's own shape",
  ),
  'actual?': type('object').describe(
    "The node the database has, in the database family's own shape",
  ),
  'dependsOn?': 'string[][]',
  'explanation?': {
    cause: openSet(MISMATCH_CAUSES),
    'notProvided?': 'object',
  },
});
type SchemaIssueOutput = typeof schemaIssueOutput.infer;

function explanationOf(explanation: MismatchExplanation): SchemaIssueOutput['explanation'] {
  switch (explanation.cause) {
    case 'differs':
    case 'possibly-equivalent':
    case 'in-progress':
      return { cause: explanation.cause };
    case 'database-capabilities-not-provided':
      return { cause: explanation.cause, notProvided: { ...explanation.notProvided } };
    default: {
      const later: FutureCase = explanation.cause;
      return { cause: later };
    }
  }
}

export function schemaIssueOf(issue: SchemaDiffIssue): SchemaIssueOutput {
  const explanation = issue.explanation;
  return {
    path: [...issue.path],
    ...ifDefined('expected', issue.expected),
    ...ifDefined('actual', issue.actual),
    ...ifDefined(
      'dependsOn',
      issue.dependsOn?.map((path) => [...path]),
    ),
    ...ifDefined('explanation', explanation === undefined ? undefined : explanationOf(explanation)),
  };
}

const spaceSchemaOutput = type({
  spaceId: 'string',
  issues: schemaIssueOutput.array(),
  warnings: schemaIssueOutput.array(),
});

export function spaceSchemaOf(
  spaceId: string,
  result: VerifyDatabaseSchemaResult,
): typeof spaceSchemaOutput.infer {
  return {
    spaceId,
    issues: result.schema.issues.map(schemaIssueOf),
    warnings: (result.schema.warnings?.issues ?? []).map(schemaIssueOf),
  };
}

export const dbVerifyOutput = type({
  mode: type.enumerated(...VERIFY_MODES),
  outcome: type
    .enumerated('match', 'signature-mismatch', 'schema-drift')
    .describe(
      "What the check found. `signature-mismatch`: the database's contract signature does not match the contract, or is missing; `schema-drift`: the live schema does not satisfy the contract",
    ),
  contract: hashesOutput,
  target: targetOutput,
  'signature?': type({
    'storageHash?': 'string',
    'profileHash?': 'string',
  }).describe("The database's contract signature; absent under --schema-only and when it has none"),
  schemaVerification: type.enumerated('performed', 'skipped'),
  'strict?': type('boolean').describe('Present when the schema was checked'),
  'spaces?': spaceSchemaOutput.array(),
  'unclaimed?': type('string[]').describe(
    'Live elements no contract space declares; present when the schema was checked',
  ),
  'missingCodecs?': 'string[]',
  'codecCoverageSkipped?': 'boolean',
  'leftoverSignatures?': leftoverSignatureOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has, which the next command that writes signatures removes. They do not fail the check',
    ),
});
export type DbVerifyOutput = typeof dbVerifyOutput.infer;

type DbSignStatus = KnownDbSignSpaceOutcome['status'];
type UnsignedStatus = 'failed' | 'missing-invariants' | 'conflict';

export const SIGNED_OUTCOMES = everyValueOf<Exclude<DbSignStatus, UnsignedStatus>>()([
  'created',
  'updated',
  'unchanged',
]);

const advancedRefOutput = type({ spaceId: 'string', name: 'string', hash: 'string' });

export const dbSignOutput = type({
  spaces: type({
    spaceId: 'string',
    outcome: openSet(SIGNED_OUTCOMES).describe(
      'How the space ended. `created`: it had no signature; `updated`: its signature held another contract, now in `previous`; `unchanged`: it was already signed with this contract',
    ),
    contract: hashesOutput,
    'previous?': hashesOutput,
  }).array(),
  advancedRefs: advancedRefOutput.array(),
  'removedSignatures?': leftoverSignatureOutput
    .array()
    .describe('Signatures of spaces the project no longer has that the sign removed'),
  'signaturesNotRemoved?': signatureNotRemovedOutput
    .array()
    .describe(
      'Signatures of spaces the project no longer has that the sign was to remove and did not, each with why; the next command that writes signatures removes them',
    ),
});
export type DbSignOutput = typeof dbSignOutput.infer;

/**
 * How one space ended in a `db sign` run that left some space unsigned, as `MIGRATION.SIGN_SPACES_NOT_SIGNED`
 * lists it in its `meta`.
 */
export interface DbSignSpaceResult {
  readonly spaceId: string;
  readonly outcome: DbSignStatus;
  readonly contract: typeof hashesOutput.infer;
  readonly previous?: typeof hashesOutput.infer;
  readonly missingInvariants?: readonly string[];
  readonly issues?: readonly SchemaIssueOutput[];
  readonly reason?: string;
  readonly expected?: typeof hashesOutput.infer;
  readonly found?: typeof hashesOutput.infer;
}

export const dbSchemaOutput = type({
  target: targetOutput,
  schema: type('object').describe(
    "The live schema as the database family reads it. Its shape is each family's own and is not promised",
  ),
});
export type DbSchemaOutput = typeof dbSchemaOutput.infer;
