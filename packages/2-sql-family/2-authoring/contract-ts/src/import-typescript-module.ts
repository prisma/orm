import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

export interface ContractModuleExports {
  readonly default?: unknown;
  readonly contract?: unknown;
}

/**
 * Imports a TypeScript module, and the TypeScript files it imports, as ES modules even when
 * their `package.json` says `"type": "commonjs"`. Prisma 8 is ESM-only (ADR 222), so a contract
 * module is always one.
 */
export async function importTypeScriptModule(path: string): Promise<ContractModuleExports> {
  const entry = pathToFileURL(path).href;
  const contractModules = new Set([entry]);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const partOfContract =
        specifier === entry ||
        (context.parentURL !== undefined && contractModules.has(context.parentURL));
      if (!partOfContract) {
        return resolved;
      }
      contractModules.add(resolved.url);
      return resolved.format === 'commonjs-typescript'
        ? { ...resolved, format: 'module-typescript' }
        : resolved;
    },
  });
  try {
    return await import(entry);
  } finally {
    hooks.deregister();
  }
}
