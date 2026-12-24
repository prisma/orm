import type { ContractConfig } from '@internal/config/config-types';
import { applySpecifierDefaultControlPolicy } from '@internal/contract/apply-specifier-default-control-policy';
import type { Contract, ControlPolicy } from '@internal/contract/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { ok } from '@internal/utils/result';
import { contractError } from './contract-errors';
import { importTypeScriptModule } from './import-typescript-module';

export interface TypeScriptContractSpecifierOptions {
  readonly defaultControlPolicy?: ControlPolicy;
}

/**
 * `defineContract` decides a contract's validators and relation indexes by its control policy, and the built contract does not say which of them it derived. A default applied afterwards would leave them as they are, so one that changes the policy is refused.
 */
function withDefaultControlPolicy(contract: Contract, policy: ControlPolicy | undefined): Contract {
  if (policy !== undefined && policy !== 'managed' && contract.defaultControlPolicy === undefined) {
    throw contractError(
      'CONTRACT.ARGUMENT_INVALID',
      `The config sets defaultControlPolicy: '${policy}' for a MongoDB TypeScript contract that has no default of its own. The contract's validators and relation indexes are already decided when the config reads it, so the policy would come too late. Write defaultControlPolicy: '${policy}' in defineContract, and remove it from the config.`,
      { meta: { defaultControlPolicy: policy, reason: 'default-control-policy-after-build' } },
    );
  }
  return applySpecifierDefaultControlPolicy(contract, policy);
}

// This helper stays family-agnostic and intentionally accepts the base Contract shape even when
// re-exported from a Mongo-specific package.
export function typescriptContract(
  contract: Contract,
  output?: string,
  options?: TypeScriptContractSpecifierOptions,
): ContractConfig {
  return {
    source: {
      format: 'typescript',
      load: async () => ok(withDefaultControlPolicy(contract, options?.defaultControlPolicy)),
    },
    ...ifDefined('output', output),
  };
}

export function typescriptContractFromPath(
  contractPath: string,
  output?: string,
  options?: TypeScriptContractSpecifierOptions,
): ContractConfig {
  return {
    source: {
      format: 'typescript',
      inputs: [contractPath],
      load: async (context) => {
        const [absolutePath] = context.resolvedInputs;
        if (absolutePath === undefined) {
          throw new InvariantError(
            'typescriptContractFromPath: context.resolvedInputs is empty. The CLI config loader should populate it from source.inputs.',
          );
        }
        const mod = await importTypeScriptModule(absolutePath);
        const contract = blindCast<
          Contract | undefined,
          'the module is the contract source the user named, and its export is taken as the contract it authored'
        >(mod.default ?? mod.contract);
        if (contract === undefined) {
          throw contractError(
            'CONTRACT.MODULE_EXPORT_MISSING',
            `typescriptContractFromPath: module at "${absolutePath}" has no "default" or "contract" export.`,
            { meta: { path: absolutePath } },
          );
        }
        return ok(withDefaultControlPolicy(contract, options?.defaultControlPolicy));
      },
    },
    ...ifDefined('output', output),
  };
}
