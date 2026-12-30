import type { ContractSourceDiagnostic, PrismaConfig } from '@internal/config/config-types';
import type { PslSourceSettings } from '@internal/framework-components/control';
import { createControlStack, hasPslContractBuild } from '@internal/framework-components/control';
import { printPsl } from '@internal/psl-printer';
import { ifDefined } from '@internal/utils/defined';
import { errorRuntime } from '../../utils/cli-errors';
import { chooseAction } from '../../utils/next-actions';
import { loadContractSourceWithStack, withWarningFindings } from './load-contract-source';
import { validateLoadedContract } from './validate-loaded-contract';

type ContractConfig = NonNullable<PrismaConfig['contract']>;

export interface ContractPrintOptions {
  readonly config: PrismaConfig;
  readonly contractConfig: ContractConfig;
  /** The line under the `// use prisma-8` marker saying where the file came from. */
  readonly description: string;
  /** The directory a source error shows its locations relative to. */
  readonly cwd: string;
  readonly signal?: AbortSignal;
}

export interface ContractPrintResult {
  readonly psl: string;
  /** The contract's required capabilities, which the printed schema lists in a `capabilities` block. */
  readonly requiredCapabilities: readonly string[];
  readonly sourceSettings: PslSourceSettings;
  readonly sourceWarnings: readonly ContractSourceDiagnostic[];
}

export interface ContractPrintDependencies {
  readonly printPsl: typeof printPsl;
}

const defaultContractPrintDependencies: ContractPrintDependencies = { printPsl };

/**
 * Loads the configured contract, validates it as `contract emit` does, and prints it as Prisma 8
 * PSL. One control stack serves the whole operation: the source is loaded against it, the family
 * instance is created from it, and its block descriptors and codec lookup render the text.
 *
 * @throws {CliStructuredError} the source's own code for a structured error it throws, such as
 * `CONTRACT.DEFAULT_INVALID`, `CONTRACT.SOURCE_LOAD_FAILED` for any other failure to produce a
 * contract, and `CONTRACT.PRINT_UNSUPPORTED` when the family or target cannot print it
 * @throws the family instance's error for a contract whose structure it rejects, as `contract emit`
 * reports it
 * @throws {DOMException} `AbortError` if cancelled via `signal`
 */
export async function executeContractPrint(
  options: ContractPrintOptions,
  dependencies: ContractPrintDependencies = defaultContractPrintDependencies,
): Promise<ContractPrintResult> {
  const { config, contractConfig, description, cwd, signal } = options;
  const stack = createControlStack(config);
  const loaded = await loadContractSourceWithStack({
    stack,
    source: contractConfig.source,
    cwd,
    ...ifDefined('signal', signal),
  });
  if (!loaded.ok) {
    throw withWarningFindings(loaded.failure.error, loaded.failure.warnings, cwd);
  }
  const { warnings: sourceWarnings } = loaded.value;

  const familyInstance = config.family.create(stack);
  const contract = validateLoadedContract({
    config,
    familyInstance,
    contract: loaded.value.contract,
  });
  if (!hasPslContractBuild(familyInstance)) {
    throw errorRuntime(
      'CONTRACT.PRINT_UNSUPPORTED',
      'contract print is not supported for this family',
      {
        why: 'The configured family cannot print a contract as PSL, so nothing was written.',
        nextActions: [chooseAction('Use a family and target that can print a contract as PSL.')],
      },
    );
  }
  const { document, sourceSettings } = familyInstance.buildPslContract(contract);

  return {
    psl: dependencies.printPsl(document, {
      pslBlockDescriptors: stack.authoringContributions.pslBlockDescriptors,
      description,
      requiredCapabilities: contract.requiredCapabilities,
    }),
    requiredCapabilities: contract.requiredCapabilities,
    sourceSettings,
    sourceWarnings,
  };
}
