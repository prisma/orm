/**
 * Options for the Prisma Vite plugin.
 */
export interface PrismaVitePluginOptions {
  /**
   * Debounce delay in milliseconds for re-emit on file changes.
   * @default 150
   */
  readonly debounceMs?: number;
  /**
   * Log level for plugin output.
   * - 'silent': No output
   * - 'info': Success messages and errors
   * - 'debug': Verbose output including watched files
   * @default 'info'
   */
  readonly logLevel?: 'silent' | 'info' | 'debug';
}

/**
 * The Vite plugin the factory returns. Declared by shape, not imported from `vite`, so any supported Vite accepts it and `vite` is not a peer of the published package.
 */
export interface PrismaVitePlugin {
  readonly name: string;
  configResolved(config: { readonly root: string }): void;
  configureServer(server: PrismaViteDevServer): Promise<void>;
  handleHotUpdate(context: { readonly file: string }): void;
}

/** The members of Vite's dev server the plugin uses. */
export interface PrismaViteDevServer {
  readonly httpServer: { on(event: 'close', listener: () => void): unknown } | null;
  readonly watcher: {
    add(path: string): unknown;
    unwatch(path: string): unknown;
    on(event: 'add' | 'change' | 'unlink' | 'close', listener: (path: string) => void): unknown;
    off(event: 'add' | 'change' | 'unlink', listener: (path: string) => void): unknown;
  };
  readonly ws: { send(payload: PrismaViteDevServerPayload): void };
  readonly moduleGraph: {
    onFileChange(file: string): void;
    getModuleById(id: string): PrismaViteModuleNode | undefined;
  };
  ssrLoadModule(url: string): Promise<unknown>;
}

export interface PrismaViteModuleNode {
  readonly file: string | null;
  readonly importedModules: Iterable<{ readonly id: string | null }>;
}

export type PrismaViteDevServerPayload =
  | { readonly type: 'full-reload' }
  | {
      readonly type: 'error';
      readonly err: { readonly message: string; readonly stack: string; readonly plugin: string };
    };
