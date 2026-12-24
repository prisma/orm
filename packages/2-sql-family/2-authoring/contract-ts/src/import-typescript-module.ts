import { randomUUID } from 'node:crypto';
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
 * The modules reachable from a contract module that Node keeps between loads: everything but the
 * project's own files, which every load gets a fresh copy of. A later load does not resolve a
 * cached module's imports again, and the next module it imports must still be recognised as part of
 * a contract.
 */
const cachedContractModules = new Set<string>();

/**
 * Imports a TypeScript module, and the `.ts` files it imports, as ES modules even when their
 * `package.json` says `"type": "commonjs"`. Prisma 8 is ESM-only (ADR 222), so a contract module
 * is always one.
 *
 * Node caches a module by its address, so every load adds its own query to the address of the
 * module and of the project's files it reaches. A process that lives long, such as a dev server,
 * then sees edits to them. Packages keep their address, because two copies of a class in one
 * process do not recognise each other. CommonJS files keep theirs too: Node caches those by path.
 *
 * Where the runtime has no `registerHooks`, as on Bun, only the module itself is loaded afresh.
 * Bun loads TypeScript as ESM whatever the package's type, and reads a query on a path but ignores
 * one on a `file:` address.
 */
export async function importTypeScriptModule(
  path: string,
  host: ModuleHooksHost = nodeModule,
): Promise<ContractModuleExports> {
  const loadQuery = `?prisma-load=${randomUUID()}`;
  const { registerHooks } = host;
  const address = registerHooks === undefined ? path : pathToFileURL(path).href;
  const entry = `${address}${loadQuery}`;
  const hooks = registerHooks?.({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const { parentURL } = context;
      const importedByFreshModule = parentURL?.endsWith(loadQuery) === true;
      const partOfContract =
        specifier === entry ||
        importedByFreshModule ||
        (parentURL !== undefined && cachedContractModules.has(parentURL));
      if (!partOfContract) {
        return resolved;
      }
      const { pathname } = new URL(resolved.url);
      const module =
        resolved.format === 'commonjs-typescript' && pathname.endsWith('.ts')
          ? { ...resolved, format: 'module-typescript' }
          : resolved;
      if (specifier === entry) {
        return module;
      }
      if (
        importedByFreshModule &&
        module.format?.startsWith('commonjs') !== true &&
        isProjectFile(specifier, module.url)
      ) {
        return { ...module, url: `${module.url}${loadQuery}` };
      }
      cachedContractModules.add(module.url);
      return module;
    },
  });
  try {
    return await import(entry);
  } catch (error) {
    removeFromErrors(loadQuery, error);
    throw error;
  } finally {
    hooks?.deregister();
  }
}

/** A file imported by its path, or a TypeScript file of a workspace package: Node runs no TypeScript from `node_modules`. */
function isProjectFile(specifier: string, url: string): boolean {
  const { protocol, pathname } = new URL(url);
  return (
    protocol === 'file:' &&
    !pathname.includes('/node_modules/') &&
    (/^(\.{0,2}\/|#|file:)/.test(specifier) || /\.m?ts$/.test(pathname))
  );
}

/** Takes the query out of the messages and stack traces, so that they name the real files. */
function removeFromErrors(loadQuery: string, thrown: unknown): void {
  const seen = new Set<unknown>();
  let error = thrown;
  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    for (const key of ['message', 'stack'] as const) {
      const text = error[key];
      if (text?.includes(loadQuery)) {
        Reflect.set(error, key, text.replaceAll(loadQuery, ''));
      }
    }
    error = error.cause;
  }
}
