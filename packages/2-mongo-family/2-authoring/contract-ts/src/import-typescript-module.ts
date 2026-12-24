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
 * The addresses without a query of the modules reachable from a contract module loaded so far. It
 * outlives one load because Node caches a module: a later load does not resolve a cached module's
 * imports again, and the next module it imports must still be recognised as part of a contract.
 */
const contractModules = new Set<string>();

let loadedBefore = false;

/**
 * Imports a TypeScript module, and the `.ts` files it imports, as ES modules even when their
 * `package.json` says `"type": "commonjs"`. Prisma 8 is ESM-only (ADR 222), so a contract module
 * is always one.
 *
 * Node caches a module by its address, so from the second load in a process on, every load adds its
 * own query to the address of the module and of the project's files it reaches. A process that lives
 * long, such as a dev server, then sees edits to them, and a process that loads once is not
 * affected. ES modules in packages keep their address, because two copies of a class in one process
 * do not recognise each other.
 *
 * CommonJS modules get the query although Node keeps one copy of their exports by path. When one
 * has thrown, Node lets a new import of the same address succeed without its exports, and then ends
 * the process with the first error.
 *
 * Where the runtime has no `registerHooks`, as on Bun, only the module itself is loaded afresh.
 * Bun loads TypeScript as ESM whatever the package's type, and reads a query on a path but ignores
 * one on a `file:` address.
 */
export async function importTypeScriptModule(
  path: string,
  host: ModuleHooksHost = nodeModule,
): Promise<ContractModuleExports> {
  const query = loadedBefore ? `?prisma-load=${randomUUID()}` : undefined;
  loadedBefore = true;
  try {
    return await importWithQuery(path, query, host);
  } catch (error) {
    removeQueries(error);
    throw error;
  }
}

async function importWithQuery(
  path: string,
  query: string | undefined,
  { registerHooks }: ModuleHooksHost,
): Promise<ContractModuleExports> {
  const address = pathToFileURL(path).href;
  if (registerHooks === undefined) {
    return await import(query === undefined ? address : `${path}${query}`);
  }
  const entry = `${address}${query ?? ''}`;
  contractModules.add(address);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const { parentURL } = context;
      const importedByFreshModule =
        query !== undefined && parentURL !== undefined && parentURL.endsWith(query);
      const partOfContract =
        specifier === entry ||
        importedByFreshModule ||
        (parentURL !== undefined && contractModules.has(parentURL));
      if (!partOfContract) {
        return resolved;
      }
      const module =
        resolved.format === 'commonjs-typescript' && new URL(resolved.url).pathname.endsWith('.ts')
          ? { ...resolved, format: 'module-typescript' }
          : resolved;
      if (specifier === entry) {
        return module;
      }
      contractModules.add(module.url);
      const loadsAfresh =
        query !== undefined &&
        context.conditions?.includes('import') === true &&
        (module.format?.startsWith('commonjs') === true ||
          (importedByFreshModule && isProjectFile(specifier, module.url)));
      return loadsAfresh ? { ...module, url: `${module.url}${query}` } : module;
    },
  });
  try {
    return await import(entry);
  } finally {
    hooks.deregister();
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

/** Takes the queries out of the messages and stack traces, so that they name the real files. */
function removeQueries(thrown: unknown, seen = new Set<unknown>()): void {
  if (!(thrown instanceof Error) || seen.has(thrown)) {
    return;
  }
  seen.add(thrown);
  for (const key of ['message', 'stack'] as const) {
    const text = thrown[key];
    if (text?.includes('?prisma-load=')) {
      Reflect.set(thrown, key, text.replaceAll(/\?prisma-load=[\w-]+/g, ''));
    }
  }
  const inner: readonly unknown[] = thrown instanceof AggregateError ? thrown.errors : [];
  for (const error of [thrown.cause, ...inner]) {
    removeQueries(error, seen);
  }
}
