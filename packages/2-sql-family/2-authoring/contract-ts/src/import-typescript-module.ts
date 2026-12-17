import nodeModule from 'node:module';
import { pathToFileURL } from 'node:url';

export interface ContractModuleExports {
  readonly default?: unknown;
  readonly contract?: unknown;
}

type RegisterHooks = typeof nodeModule.registerHooks;

/** Where the loader finds `registerHooks`. Bun's `node:module` has none. */
export interface ModuleHooksHost {
  readonly registerHooks?: RegisterHooks | undefined;
}

/**
 * The modules reachable from a contract module loaded so far. It outlives one load because Node
 * caches a module: a later load does not resolve a cached module's imports again, and the next
 * module it imports must still be recognised as part of a contract.
 */
const contractModules = new Set<string>();

/**
 * Imports a TypeScript module, and the `.ts` files it imports, as ES modules even when their
 * `package.json` says `"type": "commonjs"`. Prisma 8 is ESM-only (ADR 222), so a contract module
 * is always one. Where the runtime has no `registerHooks`, as on Bun, it imports the module as it
 * is: Bun loads TypeScript as ESM whatever the package's type.
 */
export async function importTypeScriptModule(
  path: string,
  host: ModuleHooksHost = nodeModule,
): Promise<ContractModuleExports> {
  const entry = pathToFileURL(path).href;
  const { registerHooks } = host;
  if (registerHooks === undefined) {
    return await import(entry);
  }
  contractModules.add(entry);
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
      return resolved.format === 'commonjs-typescript' &&
        new URL(resolved.url).pathname.endsWith('.ts')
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
