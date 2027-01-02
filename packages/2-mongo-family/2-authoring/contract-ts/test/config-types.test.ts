import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { ContractSourceContext } from '@internal/config/config-types';
import { type Contract, type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createDataTypeLookup, emptyCodecLookup } from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  type TypeScriptContractSpecifierOptions,
  typescriptContract,
  typescriptContractFromPath,
} from '../src/config-types';
import { defineContract, field, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

const emptyContext: ContractSourceContext = {
  composedExtensions: [],
  defaultNamespaceId: 'unbound',
  composedExtensionContracts: new Map(),

  authoringContributions: {
    dataTypes: {},
    type: {},
    entityTypes: {},
    pslBlockDescriptors: {},
    modelAttributes: {},
    attributeSpecs: { model: {}, field: {} },
  },
  dataTypes: { entries: {}, lookup: createDataTypeLookup([]), dataTypeOfCodec: () => undefined },
  codecLookup: { ...emptyCodecLookup, descriptorFor: () => undefined },
  controlMutationDefaults: {
    defaultFunctionRegistry: new Map(),
    generatorDescriptors: [],
  },
  generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
  resolvedInputs: [],
};

function minimalMongoContract(overrides?: {
  readonly defaultControlPolicy?: ControlPolicy;
}): Contract {
  return {
    targetFamily: 'mongo',
    target: 'mongo',
    ...overrides,
  } as unknown as Contract;
}

describe('source format discriminator', () => {
  it('typescriptContract tags the source as TypeScript', () => {
    const config = typescriptContract(minimalMongoContract());
    expect(config.source.format).toBe('typescript');
  });

  it('typescriptContractFromPath tags the source as TypeScript', () => {
    const config = typescriptContractFromPath('./contract.ts');
    expect(config.source.format).toBe('typescript');
  });
});

/** The options as a config that is not type-checked can pass them. */
function untypedOptions(options: {
  readonly defaultControlPolicy?: ControlPolicy;
}): TypeScriptContractSpecifierOptions {
  return options as TypeScriptContractSpecifierOptions;
}

function builtContract(defaultControlPolicy?: ControlPolicy): Contract {
  return defineContract({
    family: mongoFamilyPack,
    target: mongoTargetPack,
    ...(defaultControlPolicy === undefined ? {} : { defaultControlPolicy }),
    models: {
      User: model('User', {
        collection: 'users',
        fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }) },
      }),
    },
  });
}

describe('defaultControlPolicy on a contract with a collection', () => {
  /** The collections with a validator in the loaded contract, or the code of the error that loading throws. */
  const outcomeOf = async (contract: Contract, defaultControlPolicy: ControlPolicy) => {
    try {
      const loaded = await typescriptContract(
        contract,
        undefined,
        untypedOptions({ defaultControlPolicy }),
      ).source.load(emptyContext);
      if (!loaded.ok) return 'not ok';
      const { storage } = JSON.parse(JSON.stringify(loaded.value));
      const { collection } = storage.namespaces[UNBOUND_NAMESPACE_ID].entries;
      return Object.keys(collection).filter((name) => collection[name].validator !== undefined);
    } catch (error) {
      return (error as { readonly code?: string }).code;
    }
  };

  it.each<ControlPolicy>(['external', 'observed', 'tolerated'])(
    'refuses %s when the contract has no default, because its validators are already decided',
    async (policy) => {
      expect(await outcomeOf(builtContract(), policy)).toBe('CONTRACT.ARGUMENT_INVALID');
    },
  );

  it('accepts managed, which changes nothing', async () => {
    expect(await outcomeOf(builtContract(), 'managed')).toEqual(['users']);
  });

  it("accepts any policy when the contract has its own default, and keeps the contract's", async () => {
    expect(await outcomeOf(builtContract('external'), 'managed')).toEqual([]);
    expect(await outcomeOf(builtContract('managed'), 'external')).toEqual(['users']);
  });
});

describe('defaultControlPolicy specifier precedence', () => {
  it('typescriptContract keeps an existing contract default when the specifier sets another', async () => {
    const contract = minimalMongoContract({ defaultControlPolicy: 'managed' });
    const config = typescriptContract(
      contract,
      undefined,
      untypedOptions({ defaultControlPolicy: 'external' }),
    );
    const result = await config.source.load(emptyContext);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.defaultControlPolicy).toBe('managed');
  });

  it('typescriptContract applies managed when the contract omits a default', async () => {
    const contract = minimalMongoContract();
    const config = typescriptContract(
      contract,
      undefined,
      untypedOptions({ defaultControlPolicy: 'managed' }),
    );
    const result = await config.source.load(emptyContext);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.defaultControlPolicy).toBe('managed');
  });

  it('typescriptContract leaves defaultControlPolicy unset when the specifier omits it', async () => {
    const contract = minimalMongoContract();
    const config = typescriptContract(contract);
    const result = await config.source.load(emptyContext);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toHaveProperty('defaultControlPolicy');
  });

  it(
    'typescriptContractFromPath keeps an existing contract default when the specifier sets another',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-policy-'));
      const contractPath = join(tempDir, 'contract.ts');

      try {
        await writeFile(
          contractPath,
          `export default { targetFamily: 'mongo', target: 'mongo', defaultControlPolicy: 'managed' };\n`,
          'utf-8',
        );

        const config = typescriptContractFromPath(
          './contract.ts',
          undefined,
          untypedOptions({ defaultControlPolicy: 'external' }),
        );
        const result = await config.source.load({
          ...emptyContext,
          resolvedInputs: [contractPath],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.defaultControlPolicy).toBe('managed');
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    timeouts.typeScriptCompilation,
  );

  it(
    'typescriptContractFromPath refuses every policy but managed when the module omits a default',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-policy-'));
      const contractPath = join(tempDir, 'contract.ts');

      try {
        await writeFile(
          contractPath,
          `export default { targetFamily: 'mongo', target: 'mongo' };\n`,
          'utf-8',
        );

        const load = (defaultControlPolicy: ControlPolicy) =>
          typescriptContractFromPath(
            './contract.ts',
            undefined,
            untypedOptions({ defaultControlPolicy }),
          ).source.load({ ...emptyContext, resolvedInputs: [contractPath] });

        for (const policy of ['external', 'observed', 'tolerated'] as const) {
          await expect(load(policy)).rejects.toMatchObject({
            code: 'CONTRACT.ARGUMENT_INVALID',
            message: `The config sets defaultControlPolicy: '${policy}' for a MongoDB TypeScript contract that has no default of its own. The contract's validators are already decided when the config reads it, so the policy would come too late. Write defaultControlPolicy: '${policy}' in defineContract, and remove it from the config.`,
          });
        }
        expect(await load('managed')).toMatchObject({
          ok: true,
          value: { defaultControlPolicy: 'managed' },
        });
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    timeouts.typeScriptCompilation,
  );

  it(
    'typescriptContractFromPath leaves defaultControlPolicy unset when the specifier omits it',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-policy-'));
      const contractPath = join(tempDir, 'contract.ts');

      try {
        await writeFile(
          contractPath,
          `export default { targetFamily: 'mongo', target: 'mongo' };\n`,
          'utf-8',
        );

        const config = typescriptContractFromPath('./contract.ts');
        const result = await config.source.load({
          ...emptyContext,
          resolvedInputs: [contractPath],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).not.toHaveProperty('defaultControlPolicy');
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    timeouts.typeScriptCompilation,
  );
});

describe('typescriptContract', () => {
  it('returns provider result with contract', async () => {
    const contract = { targetFamily: 'mongo', target: 'mongo' } as unknown as Contract;
    const config = typescriptContract(contract, 'output/contract.json');
    const result = await config.source.load(emptyContext);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.value).toBe(contract);
    expect(config.output).toBe('output/contract.json');
    expect(config.source.inputs).toBeUndefined();
  });

  it('omits output when not provided', () => {
    const contract = { targetFamily: 'mongo', target: 'mongo' } as unknown as Contract;
    const config = typescriptContract(contract);

    expect(config.output).toBeUndefined();
    expect(config.source.inputs).toBeUndefined();
  });

  it(
    'loads a contract module from the resolved input path',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-'));
      const contractPath = join(tempDir, 'contract.ts');

      try {
        await writeFile(
          contractPath,
          `export default { targetFamily: 'mongo', target: 'mongo' };\n`,
          'utf-8',
        );

        const config = typescriptContractFromPath('./contract.ts');
        const result = await config.source.load({
          ...emptyContext,
          resolvedInputs: [contractPath],
        });

        expect(result.ok).toBe(true);
        if (!result.ok) {
          return;
        }

        expect(result.value).toMatchObject({
          targetFamily: 'mongo',
          target: 'mongo',
        });
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    timeouts.typeScriptCompilation,
  );

  it(
    'throws when the module exports neither default nor contract',
    async () => {
      const tempDir = await mkdtemp(join(tmpdir(), 'mongo-contract-ts-'));
      const contractPath = join(tempDir, 'contract.ts');

      try {
        await writeFile(contractPath, 'export const notContract = {};\n', 'utf-8');

        const config = typescriptContractFromPath('./contract.ts');

        await expect(
          config.source.load({
            ...emptyContext,
            resolvedInputs: [contractPath],
          }),
        ).rejects.toThrow(/has no "default" or "contract" export/);
        await expect(
          config.source.load({
            ...emptyContext,
            resolvedInputs: [contractPath],
          }),
        ).rejects.toMatchObject({ code: 'CONTRACT.MODULE_EXPORT_MISSING' });
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    timeouts.typeScriptCompilation,
  );

  it('throws InvariantError when resolvedInputs is empty', async () => {
    const config = typescriptContractFromPath('./contract.ts');

    await expect(config.source.load(emptyContext)).rejects.toMatchObject({
      isPrismaInvariantError: true,
    });
  });
});
