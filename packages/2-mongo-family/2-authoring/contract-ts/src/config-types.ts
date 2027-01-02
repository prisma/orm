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
  /** Write it in `defineContract`: a policy set here would come too late. */
  readonly defaultControlPolicy?: never;
}

/**
 * `defineContract` decides by the control policy which collections get a validator and which enums it accepts, so a policy that comes later cannot be applied. A config that is not type-checked can still pass one, and is refused if it would change the policy. To ignore it would let Prisma manage a database it must not touch.
 */
function withDefaultControlPolicy(contract: Contract, policy: ControlPolicy | undefined): Contract {
  if (policy !== undefined && policy !== 'managed' && contract.defaultControlPolicy === undefined) {
    throw contractError(
      'CONTRACT.ARGUMENT_INVALID',
      `The config sets defaultControlPolicy: '${policy}' for a MongoDB TypeScript contract that has no default of its own. The contract's validators are already decided when the config reads it, so the policy would come too late. Write defaultControlPolicy: '${policy}' in defineContract, and remove it from the config.`,
      { meta: { defaultControlPolicy: policy, reason: 'default-control-policy-after-build' } },
    );
  }
  return applySpecifierDefaultControlPolicy(contract, policy);
}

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
