import type { ControlPolicy } from '@internal/contract/types';
import type { Diagnostic } from '@prisma/cli-engine/protocol';
import { type } from 'arktype';
import { everyValueOf, type KnownCases, openSet, targetOutput } from './shapes';

const CONTROL_POLICIES = everyValueOf<KnownCases<ControlPolicy>>()([
  'managed',
  'tolerated',
  'external',
  'observed',
]);

const hashFields = {
  storageHash: 'string',
  'executionHash?': 'string',
  profileHash: 'string',
} as const;

export const contractEmitOutput = type({
  contract: hashFields,
  files: { json: 'string', dts: 'string' },
  pinnedFiles: type({ spaceId: 'string', path: 'string' }).array(),
  'removedSpaceFolders?': type({ spaceId: 'string', path: 'string' })
    .array()
    .describe(
      'Pinned folders under the migrations directory that emit removed, because no configured extension has their space any more',
    ),
  'rewrittenSnapshot?': {
    path: type('string').describe('The snapshot directory whose contract.json was updated'),
    previousProfileHash: 'string',
    profileHash: 'string',
  },
});
export type ContractEmitOutput = typeof contractEmitOutput.infer;

export const contractPrintOutput = type({
  target: targetOutput,
  psl: type({ 'path?': 'string', 'text?': 'string' }).describe(
    'The file the PSL was written to (`path`, with --output), or the PSL itself (`text`)',
  ),
  sourcePaths: type('string[]').describe(
    'The contract source files, relative to the working directory',
  ),
  sourceSettings: {
    'defaultControlPolicy?': openSet(CONTROL_POLICIES),
  },
});
export type ContractPrintOutput = typeof contractPrintOutput.infer;

export const contractInferOutput = type({ target: targetOutput, psl: { path: 'string' } });
export type ContractInferOutput = typeof contractInferOutput.infer;

export const contractFormatOutput = type({
  formatted: type('boolean').describe(
    'False when the contract source is not PSL, so nothing was formatted',
  ),
  paths: 'string[]',
});

/** A command wrote over a file that was already there. */
export function outputFileOverwrittenDiagnostic(path: string): Diagnostic {
  return {
    code: 'CLI.OUTPUT_FILE_OVERWRITTEN',
    severity: 'warn',
    summary: `Overwrote the existing file ${path}`,
    nextActions: [],
    where: { path },
  };
}
