import type {
  ContractSourceContext,
  ContractSourceDiagnostic,
} from '@internal/config/config-types';
import type { Contract } from '@internal/contract/types';
import type { CapabilitiesSymbol } from '@internal/psl-parser';
import type { DocumentAst, PslSources } from '@internal/psl-parser/syntax';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import { notOk, ok, type Result } from '@internal/utils/result';
import { basename } from 'pathe';

/**
 * What a target does for a Prisma schema whose contract lists its required capabilities neither in a `capabilities` block nor in the config: require a default list and call `onDefaulted` with the contract the source finally returns, or refuse with `message`, which shows the block to add.
 */
export type MissingRequiredCapabilities =
  | {
      readonly kind: 'default';
      readonly requiredCapabilities: RequiredCapabilities;
      readonly onDefaulted: (contract: Contract, context: ContractSourceContext) => void;
    }
  | { readonly kind: 'refuse'; readonly message: string };

export interface RequiredCapabilitiesOfSchemaInput {
  readonly capabilities: CapabilitiesSymbol | undefined;
  readonly documents: readonly DocumentAst[];
  readonly sources: PslSources;
  /** The list the author wrote in the config, beside the schema's path. */
  readonly listed: RequiredCapabilities | undefined;
  readonly missing: MissingRequiredCapabilities | undefined;
  readonly schemaPath: string;
}

/** Whether the contract takes the target's default list: it lists its capabilities nowhere. */
export function takesDefaultRequiredCapabilities(
  input: Pick<RequiredCapabilitiesOfSchemaInput, 'capabilities' | 'listed' | 'missing'>,
): boolean {
  return (
    input.capabilities === undefined &&
    input.listed === undefined &&
    input.missing?.kind === 'default'
  );
}

/**
 * The capabilities a Prisma schema's contract requires: the keys of its `capabilities` block, or the list in the config, but not both; when it has neither, the target's rule for a missing list. A source with no rule, built by the author with `prismaContract`, requires nothing.
 */
export function requiredCapabilitiesOfSchema(
  input: RequiredCapabilitiesOfSchemaInput,
): Result<readonly string[], readonly ContractSourceDiagnostic[]> {
  const { capabilities, listed, missing } = input;
  if (capabilities !== undefined) {
    if (listed !== undefined) return notOk([listedTwice(capabilities, input)]);
    return ok(capabilities.keys.map((key) => key.key));
  }
  if (listed !== undefined) return ok(listed);
  if (missing === undefined) return ok([]);
  if (missing.kind === 'default') return ok(missing.requiredCapabilities);
  return notOk([
    {
      code: 'CONTRACT.ARGUMENT_INVALID',
      message: missing.message,
      sourceId: firstSchemaFile(input) ?? input.schemaPath,
      span: {
        start: { offset: 0, line: 1, column: 1 },
        end: { offset: 0, line: 1, column: 1 },
      },
    },
  ]);
}

function listedTwice(
  capabilities: CapabilitiesSymbol,
  input: RequiredCapabilitiesOfSchemaInput,
): ContractSourceDiagnostic {
  const file = input.sources.sourceFileFor(capabilities.node.syntax).filename;
  return {
    code: 'CONTRACT.ARGUMENT_INVALID',
    message: `Your contract lists the capabilities it requires twice: in the capabilities block of ${basename(file)}, and in requiredCapabilities beside the contract path '${input.schemaPath}' in the config. List them in one place. To keep the block, delete the requiredCapabilities line beside the contract path '${input.schemaPath}' in the config.`,
    sourceId: file,
    span: capabilities.span,
  };
}

/** The first schema file in sorted path order, as the CLI and the language server both read them. */
function firstSchemaFile(input: RequiredCapabilitiesOfSchemaInput): string | undefined {
  const files = input.documents.map(
    (document) => input.sources.sourceFileFor(document.syntax).filename,
  );
  return files.sort()[0];
}
