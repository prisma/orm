import type {
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { type } from 'arktype';
import { openSet, targetOutput } from './shapes';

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
    cause: openSet(['differs', 'possibly-equivalent', 'database-capabilities-not-provided']),
    'notProvided?': 'object',
  },
});
type SchemaIssueOutput = typeof schemaIssueOutput.infer;

export function schemaIssueOf(issue: SchemaDiffIssue): SchemaIssueOutput {
  const explanation = issue.explanation;
  const notProvided: unknown =
    explanation === undefined ? undefined : Reflect.get(explanation, 'notProvided');
  return {
    path: [...issue.path],
    ...ifDefined('expected', issue.expected),
    ...ifDefined('actual', issue.actual),
    ...ifDefined(
      'dependsOn',
      issue.dependsOn?.map((path) => [...path]),
    ),
    ...ifDefined(
      'explanation',
      explanation === undefined
        ? undefined
        : {
            cause: explanation.cause,
            ...ifDefined(
              'notProvided',
              typeof notProvided === 'object' && notProvided !== null ? notProvided : undefined,
            ),
          },
    ),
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
  mode: type.enumerated('full', 'signature-only', 'schema-only'),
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
    'targetId?': type('string').describe('Present when the signature names another target'),
  }).describe("The database's contract signature; absent under --schema-only and when it has none"),
  schemaVerification: type.enumerated('performed', 'skipped'),
  'strict?': type('boolean').describe('Present when the schema was checked'),
  'spaces?': spaceSchemaOutput.array(),
  'unclaimed?': type('string[]').describe(
    'Live elements no contract space declares; present when the schema was checked',
  ),
  'missingCodecs?': 'string[]',
  'codecCoverageSkipped?': 'boolean',
});
export type DbVerifyOutput = typeof dbVerifyOutput.infer;

export const dbSignOutput = type({
  spaces: type({
    spaceId: 'string',
    outcome: openSet([
      'created',
      'updated',
      'unchanged',
      'failed',
      'missing-invariants',
      'conflict',
    ]),
    contract: hashesOutput,
    'previous?': hashesOutput,
    'missingInvariants?': 'string[]',
    'issues?': schemaIssueOutput.array(),
  }).array(),
  advancedRefs: type({ spaceId: 'string', name: 'string', hash: 'string' }).array(),
});
export type DbSignOutput = typeof dbSignOutput.infer;

export const dbSchemaOutput = type({
  target: targetOutput,
  schema: type('object').describe(
    "The live schema as the database family reads it. Its shape is each family's own and is not promised",
  ),
});
export type DbSchemaOutput = typeof dbSchemaOutput.infer;
