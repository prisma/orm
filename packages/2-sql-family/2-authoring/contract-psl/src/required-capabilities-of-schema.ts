import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { Binder, CapabilitiesSymbol } from '@internal/psl-parser';
import type { DocumentAst, PslSources } from '@internal/psl-parser/syntax';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import { besideTheContractPath } from '@internal/sql-contract/required-capabilities';
import { basename } from 'pathe';

/** A target's own refusal of a Prisma schema whose contract lists its required capabilities neither in a `capabilities` block nor in the config: `message` shows the block to add. */
export interface MissingRequiredCapabilities {
  readonly message: string;
}

export interface RequiredCapabilitiesOfSchemaInput {
  readonly capabilities: CapabilitiesSymbol | undefined;
  readonly documents: readonly DocumentAst[];
  readonly sources: PslSources;
  readonly binder: Binder;
  /** The list the author wrote in the config, beside the schema's path. */
  readonly listed: RequiredCapabilities | undefined;
  readonly missing: MissingRequiredCapabilities | undefined;
  readonly schemaPath: string;
}

/** The list to interpret a schema with, and what is wrong with where the list is written. */
export interface RequiredCapabilitiesOfSchema {
  /** `undefined` when the list is not known: the schema lists none, or the block is incomplete. The schema is still interpreted, without the checks that read the list, so its other errors show; a partial list would report models that are fine. */
  readonly requiredCapabilities: readonly string[] | undefined;
  readonly diagnostics: readonly ContractSourceDiagnostic[];
}

/**
 * The capabilities a Prisma schema's contract requires: the keys of its `capabilities` block, or the list in the config, but not both. A schema with neither is refused, with the target's message when it has one. A block beside a list in the config is reported, and the block's keys are still the list, so the schema's other errors show too.
 */
export function requiredCapabilitiesOfSchema(
  input: RequiredCapabilitiesOfSchemaInput,
): RequiredCapabilitiesOfSchema {
  const { capabilities, listed, missing } = input;
  if (capabilities !== undefined) {
    const diagnostics = [
      ...(listed === undefined ? [] : [listedTwice(capabilities, input)]),
      ...(capabilities.complete ? [] : [incomplete(capabilities, input)]),
    ];
    return {
      requiredCapabilities: capabilities.complete
        ? capabilities.keys.map((key) => key.key)
        : undefined,
      diagnostics,
    };
  }
  if (listed !== undefined) return { requiredCapabilities: listed, diagnostics: [] };
  return {
    requiredCapabilities: undefined,
    diagnostics: [
      {
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: missing?.message ?? listedNowhere(input.schemaPath),
        sourceId: firstSchemaFile(input) ?? input.schemaPath,
        span: {
          start: { offset: 0, line: 1, column: 1 },
          end: { offset: 0, line: 1, column: 1 },
        },
      },
    ],
  };
}

/** The refusal for a source the author builds with `prismaContract`, whose target gives no message of its own. */
function listedNowhere(schemaPath: string): string {
  return `State the capabilities your contract requires in a capabilities block in your schema, or in requiredCapabilities in the options of prismaContract('${schemaPath}'). The schema has no block, and the options have no list. The database package's \`/config\`, such as \`@prisma/orm-postgres/config\`, exports the lists to use. To include them in a block as \`+<name>\`, pass its \`capabilityMixins\` to prismaContract.`;
}

/** What to add to the message when the source has no supplied mixins and the block includes a mixin that cannot be found. */
function capabilityMixinsNotGiven(
  capabilities: CapabilitiesSymbol,
  { binder }: RequiredCapabilitiesOfSchemaInput,
): string {
  if (binder.capabilityMixins.length > 0) return '';
  const notFound = Array.from(capabilities.node.inclusions()).flatMap((inclusion) => {
    const name = inclusion.name();
    if (name === undefined) return [];
    const resolution = binder.symbolForNode(name.syntax);
    return resolution?.kind === 'unresolved' ? [`+${resolution.name}`] : [];
  });
  if (notFound.length === 0) return '';
  return ` prismaContract was given no capabilityMixins, so it cannot find ${notFound.join(' or ')}. To include the lists Prisma supplies, pass it \`capabilityMixins\` from the \`/config\` of your database package, such as \`@prisma/orm-postgres/config\`.`;
}

/** Said beside the errors that made the block incomplete, which the parser and the binder report, so that the result of `interpret` alone is never a failure with nothing to show. */
function incomplete(
  capabilities: CapabilitiesSymbol,
  input: RequiredCapabilitiesOfSchemaInput,
): ContractSourceDiagnostic {
  return {
    code: 'PSL_CAPABILITIES_UNKNOWN',
    message: `The capabilities block has errors, so the capabilities this contract requires are not known. Fix them; until then, the checks that need the list are skipped.${capabilityMixinsNotGiven(capabilities, input)}`,
    sourceId: input.sources.sourceFileFor(capabilities.node.syntax).filename,
    span: capabilities.span,
  };
}

function listedTwice(
  capabilities: CapabilitiesSymbol,
  input: RequiredCapabilitiesOfSchemaInput,
): ContractSourceDiagnostic {
  const file = input.sources.sourceFileFor(capabilities.node.syntax).filename;
  return {
    code: 'CONTRACT.ARGUMENT_INVALID',
    message: `Your contract lists the capabilities it requires twice: in the capabilities block of ${basename(file)}, and in requiredCapabilities ${besideTheContractPath(input.schemaPath)}. List them in one place: to keep the block, delete that requiredCapabilities line from the config.`,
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
