// Scripts load this file from source, before the workspace is built, so it may import only types.

/**
 * Canonical mapping of internal workspace packages to public publish shells
 * (ADR 242). Each internal package becomes a subpath entrypoint namespace of
 * exactly one published `@prisma/orm-*` shell: the internal root export maps
 * to `@prisma/<shell>/<entry>` and each internal subpath `./x` maps to
 * `@prisma/<shell>/<entry>/x`.
 */

export type ShellKind =
  /** Listed by every application that uses it, as a peer of the packages that use it. */
  | 'platform'
  /** The package for one database; names the platform shells it uses as peers. */
  | 'facade'
  /** Installed directly alongside whatever else the application uses. */
  | 'extension';

/** Types every entry of a shell of one of `kinds` re-exports, from another shell's published module. */
export interface EntryTypeReexport {
  /** Internal package declaring the types, e.g. `@internal/utils`. */
  readonly package: string;
  /** Its export subpath, without the `./` prefix. */
  readonly subpath: string;
  readonly names: readonly string[];
  readonly kinds: readonly ShellKind[];
}

/**
 * An application's own declarations print `FutureCase` and `NonExhaustive` when they hold a value of an open set (ADR 341), and TypeScript names a type only through an entry the application's file imports, so every facade and extension entry publishes both (ADR 242). Platform shells do not: extension authors import them from `@prisma/orm-framework/utils/types`.
 */
export const entryTypeReexports: readonly EntryTypeReexport[] = [
  {
    package: '@internal/utils',
    subpath: 'types',
    names: ['FutureCase', 'NonExhaustive'],
    kinds: ['facade', 'extension'],
  },
];

export interface ShellPackageMapping {
  /** Internal package directory, relative to the repository root. */
  readonly dir: string;
  /**
   * Internal package name, e.g. `@internal/contract`. Declared rather than
   * read from `dir/package.json` so specifier resolution works inside a
   * published bundle, where the workspace is not on disk. A test keeps the
   * two in step.
   */
  readonly name: string;
  /**
   * Entrypoint namespace inside the shell. The empty string places the
   * package directly at the shell's own namespace, so its `./x` export
   * becomes `@prisma/<shell>/x` — the shape facades and extension packs
   * use, where the shell publishes a single internal package under its
   * own name.
   */
  readonly entry: string;
  /**
   * Whether the package contributes entrypoints. Defaults to true.
   *
   * Set false for code that belongs in this shell's bundle but that nothing
   * imports by name — the shell still owns it, so a sibling depending on it
   * resolves within the shell rather than across one, but no `exports` entry
   * is published and the module is reached only through whatever already
   * pulls it in.
   */
  readonly published?: boolean;
  /**
   * The subpaths of this package the shell publishes, without the `./`
   * prefix. Omitted publishes every subpath the package exports plus the
   * package-level aggregate name.
   *
   * When listed, exactly these ship. `'.'` names the package's root export,
   * or, for a package without one, the aggregate synthesized from the listed
   * subpaths. A subpath left off stays importable by the other packages of
   * this shell, which bundle it, but neither it nor its names are published.
   * ADR 345 gives the tests a path must pass to be published.
   */
  readonly subpaths?: readonly string[];
  /**
   * Listed subpaths whose names stay out of the package's aggregate, because
   * re-exporting them there would add names to a path the last release
   * published. Each is wiring that other published packages of ours import by
   * its own path.
   */
  readonly outsideAggregate?: readonly string[];
  /**
   * Subpaths the package exports that the shell leaves unpublished on
   * purpose, each with the reason. A package that lists `subpaths` must
   * account for every subpath it exports here or there, apart from `test`
   * subpaths, which `excludedSubpaths` keeps out of every shell.
   */
  readonly unpublished?: Readonly<Record<string, string>>;
  /**
   * Subpaths built into the shell's `dist` but not exported, for code that
   * finds a file at run time through the shell's own `imports` field, such as
   * a script it starts as a separate process.
   */
  readonly privateEntries?: readonly string[];
  /**
   * A folder of the package, relative to its directory, whose `*.schema.json` files the shell copies and publishes
   * as `<entry>/<file>`: the JSON Schemas of the results its commands print under `--json`, which a reader in any
   * language reads without running code.
   */
  readonly schemaFiles?: string;
}

export interface ShellReexportMapping {
  /** Internal package name whose surface is forwarded, e.g. `@internal/contract`. */
  readonly package: string;
  /** Entrypoint namespace inside this shell that forwards to it. */
  readonly entry: string;
  /**
   * The subpaths of `package` this entry forwards, without the `./` prefix;
   * `'.'` names the package's root export, published as `<entry>` itself.
   * Every forwarded path is promised for a major version, so each is listed.
   */
  readonly subpaths: readonly string[];
}

export interface ShellDefinition {
  /** Shell directory relative to the repository root. */
  readonly dir: string;
  readonly kind: ShellKind;
  readonly packages: readonly ShellPackageMapping[];
  /**
   * Surfaces of *other* shells republished under this shell's own
   * entrypoints. Nothing is copied: each generated entry re-exports the
   * sibling shell's published entrypoint, which the shell declares as a peer
   * dependency at the range the release plan gives it, like every sibling it
   * reaches. Facades carry the
   * contract surfaces this way so that code generated for an application
   * imports them from the facade (ADR 242).
   */
  readonly reexports?: readonly ShellReexportMapping[];
  /**
   * Extra dist files to copy into the shell's dist root (globs relative to
   * the repository root), e.g. templates an internal package reads next to
   * its code via `import.meta.dirname`.
   */
  readonly copy?: readonly string[];
}

export type ShellName =
  | '@prisma/orm-framework'
  | '@prisma/orm-toolchain'
  | '@prisma/orm-family-sql'
  | '@prisma/orm-family-mongo'
  | '@prisma/orm-target-postgres'
  | '@prisma/orm-target-sqlite'
  | '@prisma/orm-target-mysql'
  | '@prisma/orm-target-mariadb'
  | '@prisma/orm-target-mongo'
  | '@prisma/orm-postgres'
  | '@prisma/orm-sqlite'
  | '@prisma/orm-mysql'
  | '@prisma/orm-mariadb'
  | '@prisma/orm-mongo'
  | '@prisma/orm-extension-postgis'
  | '@prisma/orm-extension-pgvector'
  | '@prisma/orm-extension-supabase'
  | '@prisma/orm-extension-arktype-json'
  | '@prisma/orm-extension-middleware-cache'
  | '@prisma/orm-postgres-contrib';

/**
 * The platform paths every facade republishes, whatever its family.
 *
 * Application code imports only from its facade and its extensions, never
 * from a platform shell, even though the application lists the platform
 * shells (ADR 329). So each path a generated file, an application or the
 * user documentation imports needs a name under the facade, and nothing else
 * gets one: every forwarded path is promised for a whole major version. An
 * extension author imports the platform package instead.
 *
 * Every entry lists its subpaths, so a subpath a platform package adds stays
 * off the facade until someone decides an application needs it.
 * ADR 345 gives the tests a path must pass to be published.
 */
const COMMON_FACADE_REEXPORTS: readonly ShellReexportMapping[] = [
  { package: '@internal/contract', entry: 'contract', subpaths: ['types'] },
  { package: '@internal/framework-components', entry: 'components', subpaths: ['runtime'] },
  {
    package: '@internal/vite-plugin-contract-emit',
    entry: 'vite-plugin-contract-emit',
    subpaths: ['.'],
  },
  {
    package: '@internal/migration-tools',
    entry: 'migration-tools',
    subpaths: ['aggregate', 'hash', 'io', 'spaces'],
  },
];

/**
 * The per-database part of a facade's republished surface.
 *
 * `family` is the family's contract package (`@internal/sql-contract` or
 * `@internal/mongo-contract`) and `familyPack` its control-plane pack, of
 * which only `control` is forwarded: a generated migration file of a contract
 * space imports it. `target` and `adapter` carry the codec and operation
 * types emitted contracts reference; `runtime` is the family runtime an
 * application drives queries through.
 *
 * `family-contract` and `family-runtime` take a qualified name because the
 * facade's own `contract` and `runtime` are different modules. `target` and
 * `familyPack` list no `'.'`, so that a facade which publishes its own
 * `./target` or `./family` pack keeps that name for its own module.
 *
 * No driver is forwarded. A facade wires its own driver, and code that builds
 * a control stack by hand is an extension author's, who imports the target
 * platform package.
 */
function facadeReexports(options: {
  readonly family: string;
  readonly familySubpaths: readonly string[];
  readonly familyPack: string;
  readonly target: string;
  readonly targetSubpaths: readonly string[];
  readonly adapter: string;
  readonly adapterSubpaths: readonly string[];
  readonly runtime: string;
  readonly queryBuilders: readonly ShellReexportMapping[];
}): ShellReexportMapping[] {
  return [
    ...COMMON_FACADE_REEXPORTS,
    { package: options.family, entry: 'family-contract', subpaths: options.familySubpaths },
    { package: options.familyPack, entry: 'family', subpaths: ['control'] },
    { package: options.target, entry: 'target', subpaths: options.targetSubpaths },
    ...(options.adapterSubpaths.length === 0
      ? []
      : [{ package: options.adapter, entry: 'adapter', subpaths: options.adapterSubpaths }]),
    { package: options.runtime, entry: 'family-runtime', subpaths: ['.'] },
    ...options.queryBuilders,
  ];
}

/**
 * The SQL family's query surfaces, republished by every SQL facade. `param`,
 * which gives a raw SQL value its codec, is re-exported by each facade's own
 * `runtime` rather than forwarding `relational-core/expression`, which holds
 * 54 names to give an application one. `relational-core/ast` is forwarded
 * whole: a middleware that rewrites a query builds conditions from its classes
 * (the docs site's middleware pages import `AndExpr`, `BinaryExpr`, `ColumnRef`
 * and `ParamRef`), which classes a middleware needs is open-ended, and the path
 * is already GA in the SQL family, so forwarding it promises no new name.
 */
const SQL_QUERY_REEXPORTS: readonly ShellReexportMapping[] = [
  { package: '@internal/sql-orm-client', entry: 'orm-client', subpaths: ['.'] },
  { package: '@internal/sql-relational-core', entry: 'relational-core', subpaths: ['ast'] },
  { package: '@internal/sql-builder', entry: 'builder', subpaths: ['runtime', 'types'] },
];

/**
 * The Mongo family's query surfaces.
 *
 * `orm` carries `DefaultModelRow`, the type an application names when it
 * writes a function over a query result, and `query-ast/execution` is what a
 * generated file imports.
 */
const MONGO_QUERY_REEXPORTS: readonly ShellReexportMapping[] = [
  { package: '@internal/mongo-orm', entry: 'orm', subpaths: ['.'] },
  { package: '@internal/mongo-query-builder', entry: 'query-builder', subpaths: ['.'] },
  { package: '@internal/mongo-query-ast', entry: 'query-ast', subpaths: ['execution'] },
  { package: '@internal/mongo-value', entry: 'value', subpaths: ['.'] },
];

const SQL_FAMILY = {
  family: '@internal/sql-contract',
  familySubpaths: ['types'],
  familyPack: '@internal/family-sql',
  runtime: '@internal/sql-runtime',
  queryBuilders: SQL_QUERY_REEXPORTS,
} as const;

export const publicShells: ReadonlyMap<ShellName, ShellDefinition> = new Map<
  ShellName,
  ShellDefinition
>([
  [
    '@prisma/orm-framework',
    {
      dir: 'packages/9-public/@prisma/orm-framework',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/1-framework/0-foundation/contract',
          name: '@internal/contract',
          entry: 'contract',
          subpaths: [
            '.',
            'apply-specifier-default-control-policy',
            'contract-validation-error',
            'default-namespace',
            'enum-accessor',
            'format-version',
            'hashing',
            'hashing-utils',
            'is-plain-record',
            'stored-format',
            'types',
            'validate-domain',
            'validate-once',
            'validate-storage',
          ],
          // Wiring the families and the toolchain use to read stored files. It was
          // contract/internal/format-version, which the aggregate left out, so re-exporting
          // it now would add its names to @prisma/orm-framework/contract.
          outsideAggregate: ['stored-format'],
          unpublished: {
            'resolve-domain-model': 'nothing outside its own package imports it',
          },
        },
        {
          dir: 'packages/1-framework/0-foundation/utils',
          name: '@internal/utils',
          entry: 'utils',
          subpaths: [
            'abortable',
            'array-equal',
            'assertions',
            'canonical-stringify',
            'casts',
            'defined',
            'guards',
            'hash-content',
            'invariant-error',
            'json',
            'promise',
            'redact-db-url',
            'result',
            'simplify-deep',
            'structured-error',
            'suppress-idle-connection-errors',
            'text',
            'types',
            'upgrade-guides',
          ],
          unpublished: {
            'printable-next-actions':
              'only this package and `@internal/errors` put next actions on an error',
            'result-combinators':
              'only psl-parser uses `and` and `or`; publishing them later beside `result` is a plain addition',
          },
        },
        {
          dir: 'packages/1-framework/1-core/config',
          name: '@internal/config',
          entry: 'config',
          subpaths: ['.', 'config-types'],
        },
        {
          dir: 'packages/1-framework/1-core/errors',
          name: '@internal/errors',
          entry: 'errors',
          subpaths: ['.', 'control', 'execution', 'migration'],
          unpublished: {
            'enum-codec-errors': 'only contract-authoring raises this error',
          },
        },
        {
          dir: 'packages/1-framework/1-core/framework-components',
          name: '@internal/framework-components',
          entry: 'components',
          subpaths: [
            '.',
            'authoring',
            'codec',
            'components',
            'control',
            'emission',
            'execution',
            'ir',
            'psl-ast',
            'runtime',
            'utils',
          ],
          unpublished: {
            'authoring-namespaces':
              'only contract-authoring merges and checks authoring namespaces',
            'tagged-literal': "only psl-parser resolves a backtick string's escapes",
            'type-choice-messages': 'only psl-parser words its type-choice argument errors with it',
          },
        },
        {
          dir: 'packages/1-framework/1-core/operations',
          name: '@internal/operations',
          entry: 'operations',
          subpaths: ['.'],
        },
        {
          dir: 'packages/1-framework/1-core/ts-render',
          name: '@internal/ts-render',
          entry: 'ts-render',
          subpaths: ['.'],
          unpublished: {
            'ts-template-text': 'only framework-components writes TypeScript template literals',
          },
        },
        {
          dir: 'packages/1-framework/2-authoring/contract',
          name: '@internal/contract-authoring',
          entry: 'contract-authoring',
          subpaths: ['.'],
        },
        {
          dir: 'packages/1-framework/2-authoring/ids',
          name: '@internal/ids',
          entry: 'ids',
          subpaths: ['.', 'runtime'],
        },
        {
          dir: 'packages/1-framework/2-authoring/psl-parser',
          name: '@internal/psl-parser',
          entry: 'psl-parser',
          subpaths: ['.', 'format', 'interpret', 'syntax'],
          unpublished: {
            tokenizer: 'only our maintainers’ documents name it',
          },
        },
        {
          dir: 'packages/1-framework/2-authoring/psl-printer',
          name: '@internal/psl-printer',
          entry: 'psl-printer',
          subpaths: ['.'],
        },
        {
          dir: 'packages/3-targets/0-shared/type-implementations',
          name: '@internal/type-implementations',
          entry: 'type-implementations',
          subpaths: [
            'big-number',
            'boolean',
            'date',
            'decimal',
            'duration',
            'json',
            'now',
            'temporal',
            'temporal-text',
          ],
        },
        {
          dir: 'packages/3-targets/0-shared/target-package-config',
          name: '@internal/target-package-config',
          entry: 'target-package-config',
          subpaths: ['type-declarations'],
        },
      ],
    },
  ],
  [
    '@prisma/orm-toolchain',
    {
      dir: 'packages/9-public/@prisma/orm-toolchain',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/1-framework/3-tooling/cli',
          name: '@internal/cli',
          entry: 'cli',
          // After the S5 cutover the root export — the engine-mounted `orm`
          // command family, imported by the unified `prisma` shell as
          // `@prisma/orm-toolchain/cli` — is the published CLI surface. The
          // commander-era `./cli/commands/*` factories are gone, and the
          // workspace-local standalone bin is not published.
          subpaths: ['.', 'migration-cli', 'control-api', 'config-types', 'init-contribution'],
          schemaFiles: 'output-schemas',
          unpublished: {
            'contract-emit': 'only the Vite plugin, another package of the toolchain, imports it',
            'control-api/testing': 'nothing imports it',
          },
        },
        {
          dir: 'packages/1-framework/3-tooling/cli-telemetry',
          name: '@internal/cli-telemetry',
          entry: 'cli-telemetry',
          // Only the commands of this package use the telemetry client, and they start
          // the sender as a separate process through the `#cli-telemetry-sender` import.
          subpaths: [],
          privateEntries: ['sender'],
          unpublished: {
            '.': 'only the commands of the toolchain import it',
            sender: 'nothing imports it: the commands start it as a separate process',
          },
        },
        {
          dir: 'packages/1-framework/3-tooling/config-loader',
          name: '@internal/config-loader',
          entry: 'config-loader',
          subpaths: ['.'],
          unpublished: {
            'next-action-text': 'only the CLI and the language server show next actions as text',
          },
        },
        {
          dir: 'packages/1-framework/3-tooling/emitter',
          name: '@internal/emitter',
          entry: 'emitter',
          subpaths: ['domain-type-generation'],
          unpublished: {
            '.': "only other packages of the toolchain, and the repository's publishing tools, import it",
            'type-expression-safety': 'nothing imports it',
          },
        },
        // Bundled, not published. Editors reach the language server by
        // spawning the CLI's `lsp` command and talking to it over stdio,
        // never by importing it, so a module entrypoint would be surface
        // with no importer. The CLI depends on it, so the shell still
        // carries the code — it just does not name it.
        {
          dir: 'packages/1-framework/3-tooling/language-server',
          name: '@internal/language-server',
          entry: 'language-server',
          published: false,
          subpaths: [],
          unpublished: {
            '.': 'only the CLI imports it, for its `lsp` command',
          },
        },
        {
          dir: 'packages/1-framework/3-tooling/migration',
          name: '@internal/migration-tools',
          entry: 'migration-tools',
          subpaths: [
            '.',
            'aggregate',
            'hash',
            'invariants',
            'io',
            'ledger-origin',
            'migration',
            'migration-ts',
            'package',
            'refs',
            'spaces',
          ],
          unpublished: {
            'aggregate-loading': 'only the CLI imports it',
            'aggregate-planning': 'only the CLI imports it',
            'aggregate-verification': 'only the CLI imports it',
            constants: 'only the CLI imports it',
            'contract-snapshot-store': 'only the CLI imports it',
            errors: 'only the CLI imports it',
            graph: 'only the CLI imports it',
            metadata: 'only the CLI imports it',
            'migration-reading': 'only the CLI imports it',
            'migration-writing': 'only the CLI imports it',
            'migration-graph': 'only the CLI imports it',
            'ref-files': 'only the CLI imports it',
            'ref-resolution': 'only the CLI imports it',
            'space-directories': 'only the CLI imports it',
            'space-planning': 'only the CLI imports it',
          },
        },
        {
          dir: 'packages/1-framework/3-tooling/vite-plugin-contract-emit',
          name: '@internal/vite-plugin-contract-emit',
          entry: 'vite-plugin-contract-emit',
          subpaths: ['.'],
        },
      ],
    },
  ],
  [
    '@prisma/orm-family-sql',
    {
      dir: 'packages/9-public/@prisma/orm-family-sql',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/2-sql-family/1-core/contract',
          name: '@internal/sql-contract',
          entry: 'contract',
          subpaths: [
            '.',
            'capability-messages',
            'capability-providers',
            'check-expressions',
            'codec-json-type',
            'contract-view',
            'data-type',
            'data-type-support',
            'entity-handle-lowering-hook',
            'entity-kinds',
            'foreign-key-materialization',
            'generated-id-column-aliases',
            'index-naming',
            'index-types',
            'normal-form',
            'referential-action-sql',
            'required-capabilities',
            'resolve-storage-table',
            'sql-expression',
            'types',
            'value-set-derivation-hook',
          ],
          unpublished: {
            'refused-value':
              'only other packages of the SQL family import it, from code an init entrypoint loads, so it stays off the wide `family-wiring` module',
            'authored-check-naming': 'only other packages of the SQL family import it',
            factories: 'only tests import it',
            'index-type-validation': 'only other packages of the SQL family import it',
            validators: 'only other packages of the SQL family import it',
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        {
          dir: 'packages/2-sql-family/1-core/errors',
          name: '@internal/sql-errors',
          entry: 'errors',
          subpaths: ['.'],
        },
        {
          dir: 'packages/2-sql-family/1-core/operations',
          name: '@internal/sql-operations',
          entry: 'operations',
          subpaths: ['.'],
          unpublished: {
            'query-operation-settlement': 'only other packages of the SQL family import it',
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        {
          dir: 'packages/2-sql-family/1-core/schema-ir',
          name: '@internal/sql-schema-ir',
          entry: 'schema-ir',
          subpaths: ['naming', 'types'],
          unpublished: {
            '.': 'nothing imports it: its names are on the `naming` and `types` subpaths',
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        {
          dir: 'packages/2-sql-family/2-authoring/contract-prisma7',
          name: '@internal/sql-contract-prisma7',
          entry: 'contract-prisma7',
          subpaths: ['provider'],
        },
        {
          dir: 'packages/2-sql-family/2-authoring/contract-psl',
          name: '@internal/sql-contract-psl',
          entry: 'contract-psl',
          subpaths: ['map-names', 'provider'],
          unpublished: {
            '.': 'only tests import it',
            'attribute-specs': 'only other packages of the SQL family import it',
            'default-table-name': 'only other packages of the SQL family import it',
            diagnostics: 'only other packages of the SQL family import it',
            resolution: 'only other packages of the SQL family import it',
          },
        },
        {
          dir: 'packages/2-sql-family/2-authoring/contract-ts',
          name: '@internal/sql-contract-ts',
          entry: 'contract-ts',
          subpaths: ['config-types', 'contract-builder'],
          unpublished: {
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        // Bundled, not published: the family's control descriptor is the one
        // importer, and it lives in this shell.
        {
          dir: 'packages/2-sql-family/3-tooling/emitter',
          name: '@internal/sql-contract-emitter',
          entry: 'contract-emitter',
          published: false,
          subpaths: [],
          unpublished: {
            '.': "the family's control descriptor, in this shell, is its one importer",
          },
        },
        {
          dir: 'packages/2-sql-family/4-lanes/relational-core',
          name: '@internal/sql-relational-core',
          entry: 'relational-core',
          subpaths: [
            '.',
            'aggregate-descriptor-registry',
            'ast',
            'codec-descriptor-registry',
            'collection-methods',
            'contract-free',
            'expression',
            'index-reference',
            'plan',
            'query-lane-context',
            'query-operations',
            'types',
          ],
          unpublished: {
            'execution-context': 'only other packages of the SQL family import it',
            functions: 'only other packages of the SQL family import it',
            middleware: 'only other packages of the SQL family import it',
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        {
          dir: 'packages/2-sql-family/4-lanes/sql-builder',
          name: '@internal/sql-builder',
          entry: 'builder',
          subpaths: ['runtime', 'types'],
          unpublished: {
            '.': 'only tests import it',
          },
        },
        {
          dir: 'packages/2-sql-family/5-runtime',
          name: '@internal/sql-runtime',
          entry: 'runtime',
          subpaths: ['.'],
          unpublished: {
            'family-wiring': 'names only other packages of the SQL family import',
          },
        },
        {
          dir: 'packages/2-sql-family/9-family',
          name: '@internal/family-sql',
          entry: 'family',
          subpaths: [
            'contract-entry',
            'control',
            'control-adapter',
            'diff',
            'ir',
            'migration',
            'pack',
            'prisma-tables',
            'psl-build',
            'psl-infer',
            'runtime',
            'verify',
          ],
        },
        // Platform code despite its `3-extensions/` directory: both SQL
        // facades depend on it, and one module may live in only one
        // published package, so it cannot be duplicated into each facade.
        {
          dir: 'packages/3-extensions/sql-orm-client',
          name: '@internal/sql-orm-client',
          entry: 'orm-client',
          subpaths: ['.'],
        },
      ],
    },
  ],
  [
    '@prisma/orm-family-mongo',
    {
      dir: 'packages/9-public/@prisma/orm-family-mongo',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/2-mongo-family/1-foundation/mongo-codec',
          name: '@internal/mongo-codec',
          entry: 'codec',
        },
        {
          dir: 'packages/2-mongo-family/1-foundation/mongo-contract',
          name: '@internal/mongo-contract',
          entry: 'contract',
          subpaths: ['.', 'data-type', 'entity-kinds', 'normal-form'],
          unpublished: {
            'stored-names': 'only the ORM and the contract builder need these names',
          },
        },
        {
          dir: 'packages/2-mongo-family/1-foundation/mongo-value',
          name: '@internal/mongo-value',
          entry: 'value',
          subpaths: ['.', 'bson-text'],
          unpublished: {
            'bson-scalar-key': "only the MongoDB family's own packages import it",
            'extended-json': "only the MongoDB family's own packages import it",
          },
        },
        {
          dir: 'packages/2-mongo-family/2-authoring/contract-prisma6',
          name: '@internal/mongo-contract-prisma6',
          entry: 'contract-prisma6',
          subpaths: ['provider'],
        },
        {
          dir: 'packages/2-mongo-family/2-authoring/contract-psl',
          name: '@internal/mongo-contract-psl',
          entry: 'contract-psl',
        },
        {
          dir: 'packages/2-mongo-family/2-authoring/contract-ts',
          name: '@internal/mongo-contract-ts',
          entry: 'contract-ts',
        },
        {
          dir: 'packages/2-mongo-family/3-tooling/emitter',
          name: '@internal/mongo-emitter',
          entry: 'emitter',
        },
        {
          dir: 'packages/2-mongo-family/3-tooling/mongo-schema-ir',
          name: '@internal/mongo-schema-ir',
          entry: 'schema-ir',
        },
        {
          dir: 'packages/2-mongo-family/4-query/query-ast',
          name: '@internal/mongo-query-ast',
          entry: 'query-ast',
        },
        {
          dir: 'packages/2-mongo-family/5-query-builders/orm',
          name: '@internal/mongo-orm',
          entry: 'orm',
        },
        {
          dir: 'packages/2-mongo-family/5-query-builders/query-builder',
          name: '@internal/mongo-query-builder',
          entry: 'query-builder',
        },
        {
          dir: 'packages/2-mongo-family/6-transport/mongo-lowering',
          name: '@internal/mongo-lowering',
          entry: 'lowering',
        },
        {
          dir: 'packages/2-mongo-family/6-transport/mongo-wire',
          name: '@internal/mongo-wire',
          entry: 'wire',
        },
        {
          dir: 'packages/2-mongo-family/7-runtime',
          name: '@internal/mongo-runtime',
          entry: 'runtime',
        },
        {
          dir: 'packages/2-mongo-family/9-family',
          name: '@internal/family-mongo',
          entry: 'family',
        },
      ],
    },
  ],
  [
    '@prisma/orm-target-postgres',
    {
      dir: 'packages/9-public/@prisma/orm-target-postgres',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/3-targets/postgres/1-target',
          name: '@internal/target-postgres',
          entry: 'target',
          subpaths: [
            'codec-descriptor',
            'codec-ids',
            'codec-types',
            'codecs',
            'control',
            'data-types',
            'full-text',
            'full-text-index-authoring',
            'migration',
            'operation-types',
            'pack',
            'planner-target-details',
            'prisma7-binding',
            'rls-canonicalize',
            'runtime',
            'server-version',
            'server-version-range',
            'sql-utils',
            'types',
          ],
          unpublished: {
            aggregates: 'only other packages of the PostgreSQL target import it',
            'codec-registry': 'only other packages of the PostgreSQL target import it',
            'contract-free': 'only other packages of the PostgreSQL target import it',
            'data-transform': 'only tests import it',
            'date-time-now-generators': 'only other packages of the PostgreSQL target import it',
            ddl: 'only other packages of the PostgreSQL target import it',
            'default-normalizer': 'only other packages of the PostgreSQL target import it',
            'diff-database-schema': 'only tests import it',
            errors: 'only other packages of the PostgreSQL target import it',
            'issue-planner': 'only tests import it',
            'list-decoder': 'only other packages of the PostgreSQL target import it',
            'native-type-normalizer': 'only other packages of the PostgreSQL target import it',
            'op-factory-call': 'only tests import it',
            planner: 'only tests import it',
            'planner-ddl-builders': 'only tests import it',
            'planner-identity-values': 'only tests import it',
            'planner-produced-postgres-migration': 'only tests import it',
            'planner-schema-lookup': 'only tests import it',
            'planner-sql-checks': 'only tests import it',
            registry: 'only other packages of the PostgreSQL target import it',
            'render-ops': 'only tests import it',
            'render-typescript': 'only tests import it',
            'schema-ir-annotations': 'only tests import it',
            'rls-policy-sql': 'only other packages of the PostgreSQL target import it',
            'schema-node-kinds': 'only other packages of the PostgreSQL target import it',
            'server-version-number': 'only other packages of the PostgreSQL target import it',
            'signature-lock': 'only other packages of the PostgreSQL target import it',
            'sql-identifiers': 'only other packages of the PostgreSQL target import it',
            'sql-literals': 'only other packages of the PostgreSQL target import it',
            'transaction-isolation': 'only other packages of the PostgreSQL target import it',
          },
        },
        {
          dir: 'packages/3-targets/postgres/2-adapter',
          name: '@internal/adapter-postgres',
          entry: 'adapter',
          subpaths: ['adapter', 'column-types', 'control', 'runtime'],
          unpublished: {
            capabilities: 'nothing imports it',
            'sql-renderer': 'only the PostgreSQL codec testkit, which is not published, imports it',
            types: 'only the PostgreSQL codec testkit, which is not published, imports it',
          },
        },
        {
          dir: 'packages/3-targets/postgres/3-driver',
          name: '@internal/driver-postgres',
          entry: 'driver',
          subpaths: ['.', 'capabilities', 'connection-password', 'control', 'runtime'],
          outsideAggregate: ['connection-password'],
        },
      ],
    },
  ],
  [
    '@prisma/orm-target-sqlite',
    {
      dir: 'packages/9-public/@prisma/orm-target-sqlite',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/3-targets/sqlite/1-target',
          name: '@internal/target-sqlite',
          entry: 'target',
        },
        {
          dir: 'packages/3-targets/sqlite/2-adapter',
          name: '@internal/adapter-sqlite',
          entry: 'adapter',
        },
        {
          dir: 'packages/3-targets/sqlite/3-driver',
          name: '@internal/driver-sqlite',
          entry: 'driver',
        },
      ],
    },
  ],
  [
    '@prisma/orm-target-mysql',
    {
      dir: 'packages/9-public/@prisma/orm-target-mysql',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/3-targets/mysql/1-mysql/1-target',
          name: '@internal/target-mysql',
          entry: 'target',
        },
        {
          dir: 'packages/3-targets/mysql/1-mysql/2-adapter',
          name: '@internal/adapter-mysql',
          entry: 'adapter',
        },
        {
          dir: 'packages/3-targets/mysql/1-mysql/3-driver',
          name: '@internal/driver-mysql',
          entry: 'driver',
        },
      ],
    },
  ],
  // MariaDB extends MySQL: this shell publishes only the MariaDB packages, and
  // reaches MySQL's through `@prisma/orm-target-mysql`, their one owner.
  [
    '@prisma/orm-target-mariadb',
    {
      dir: 'packages/9-public/@prisma/orm-target-mariadb',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/3-targets/mysql/2-mariadb/1-target',
          name: '@internal/target-mariadb',
          entry: 'target',
        },
        {
          dir: 'packages/3-targets/mysql/2-mariadb/2-adapter',
          name: '@internal/adapter-mariadb',
          entry: 'adapter',
        },
        {
          dir: 'packages/3-targets/mysql/2-mariadb/3-driver',
          name: '@internal/driver-mariadb',
          entry: 'driver',
        },
      ],
    },
  ],
  [
    '@prisma/orm-target-mongo',
    {
      dir: 'packages/9-public/@prisma/orm-target-mongo',
      kind: 'platform',
      packages: [
        {
          dir: 'packages/3-targets/mongo/1-target',
          name: '@internal/target-mongo',
          entry: 'target',
        },
        {
          dir: 'packages/3-targets/mongo/2-adapter',
          name: '@internal/adapter-mongo',
          entry: 'adapter',
        },
        {
          dir: 'packages/3-targets/mongo/3-driver',
          name: '@internal/driver-mongo',
          entry: 'driver',
        },
      ],
    },
  ],
  [
    '@prisma/orm-postgres',
    {
      dir: 'packages/9-public/@prisma/orm-postgres',
      kind: 'facade',
      packages: [
        { dir: 'packages/3-targets/postgres/9-facade', name: '@internal/postgres', entry: '' },
      ],
      copy: ['packages/3-targets/postgres/9-facade/dist/*.md'],
      reexports: facadeReexports({
        ...SQL_FAMILY,
        target: '@internal/target-postgres',
        targetSubpaths: [
          'codec-ids',
          'codec-types',
          'full-text',
          'migration',
          'operation-types',
          'planner-target-details',
          'runtime',
        ],
        adapter: '@internal/adapter-postgres',
        adapterSubpaths: ['column-types'],
      }),
    },
  ],
  [
    '@prisma/orm-sqlite',
    {
      dir: 'packages/9-public/@prisma/orm-sqlite',
      kind: 'facade',
      packages: [
        { dir: 'packages/3-targets/sqlite/9-facade', name: '@internal/sqlite', entry: '' },
      ],
      copy: ['packages/3-targets/sqlite/9-facade/dist/*.md'],
      // Migration snapshots that earlier releases wrote import `adapter/codec-types`.
      reexports: facadeReexports({
        ...SQL_FAMILY,
        target: '@internal/target-sqlite',
        targetSubpaths: [
          'codec-ids',
          'codec-types',
          'migration',
          'planner-target-details',
          'runtime',
        ],
        adapter: '@internal/adapter-sqlite',
        adapterSubpaths: ['codec-types', 'column-types'],
      }),
    },
  ],
  [
    '@prisma/orm-mysql',
    {
      dir: 'packages/9-public/@prisma/orm-mysql',
      kind: 'facade',
      packages: [
        { dir: 'packages/3-targets/mysql/1-mysql/9-facade', name: '@internal/mysql', entry: '' },
      ],
      copy: ['packages/3-targets/mysql/1-mysql/9-facade/dist/*.md'],
      // Migration snapshots that earlier releases wrote import `adapter/codec-types`.
      reexports: facadeReexports({
        ...SQL_FAMILY,
        target: '@internal/target-mysql',
        targetSubpaths: ['codec-ids', 'codec-types', 'migration', 'runtime'],
        adapter: '@internal/adapter-mysql',
        adapterSubpaths: ['codec-types'],
      }),
    },
  ],
  [
    '@prisma/orm-mariadb',
    {
      dir: 'packages/9-public/@prisma/orm-mariadb',
      kind: 'facade',
      packages: [
        {
          dir: 'packages/3-targets/mysql/2-mariadb/9-facade',
          name: '@internal/mariadb',
          entry: '',
        },
      ],
      // Migration snapshots that earlier releases wrote import `adapter/codec-types`.
      reexports: facadeReexports({
        ...SQL_FAMILY,
        target: '@internal/target-mariadb',
        targetSubpaths: ['migration', 'runtime'],
        adapter: '@internal/adapter-mariadb',
        adapterSubpaths: ['codec-types'],
      }),
    },
  ],
  [
    '@prisma/orm-mongo',
    {
      dir: 'packages/9-public/@prisma/orm-mongo',
      kind: 'facade',
      packages: [{ dir: 'packages/3-targets/mongo/9-facade', name: '@internal/mongo', entry: '' }],
      copy: ['packages/3-targets/mongo/9-facade/dist/*.md'],
      // Migration snapshots that earlier releases wrote import `family-contract`.
      reexports: facadeReexports({
        family: '@internal/mongo-contract',
        familySubpaths: ['.'],
        familyPack: '@internal/family-mongo',
        runtime: '@internal/mongo-runtime',
        target: '@internal/target-mongo',
        targetSubpaths: ['codec-ids', 'codec-types', 'migration', 'runtime'],
        adapter: '@internal/adapter-mongo',
        adapterSubpaths: [],
        queryBuilders: MONGO_QUERY_REEXPORTS,
      }),
    },
  ],
  [
    '@prisma/orm-extension-postgis',
    {
      dir: 'packages/9-public/@prisma/orm-extension-postgis',
      kind: 'extension',
      packages: [
        { dir: 'packages/3-extensions/postgis', name: '@internal/extension-postgis', entry: '' },
      ],
    },
  ],
  [
    '@prisma/orm-extension-pgvector',
    {
      dir: 'packages/9-public/@prisma/orm-extension-pgvector',
      kind: 'extension',
      packages: [
        {
          dir: 'packages/3-extensions/pgvector',
          name: '@internal/extension-pgvector',
          entry: '',
        },
      ],
    },
  ],
  [
    '@prisma/orm-postgres-contrib',
    {
      dir: 'packages/9-public/@prisma/orm-postgres-contrib',
      kind: 'extension',
      // One entrypoint group per trusted PostgreSQL contrib module (ADR 312).
      packages: [
        {
          dir: 'packages/3-extensions/citext',
          name: '@internal/extension-citext',
          entry: 'citext',
          subpaths: ['codec-types', 'column-types', 'control', 'pack', 'runtime'],
        },
        {
          dir: 'packages/3-extensions/cube',
          name: '@internal/extension-cube',
          entry: 'cube',
          subpaths: [
            'codec-types',
            'column-types',
            'control',
            'operation-types',
            'pack',
            'runtime',
          ],
        },
        {
          dir: 'packages/3-extensions/hstore',
          name: '@internal/extension-hstore',
          entry: 'hstore',
          subpaths: [
            'codec-types',
            'column-types',
            'control',
            'operation-types',
            'pack',
            'runtime',
          ],
        },
        {
          dir: 'packages/3-extensions/ltree',
          name: '@internal/extension-ltree',
          entry: 'ltree',
          subpaths: [
            'codec-types',
            'column-types',
            'control',
            'operation-types',
            'pack',
            'runtime',
          ],
        },
        {
          dir: 'packages/3-extensions/pg_trgm',
          name: '@internal/extension-pg_trgm',
          entry: 'pg_trgm',
          subpaths: ['control', 'operation-types', 'pack', 'runtime'],
        },
        {
          dir: 'packages/3-extensions/unaccent',
          name: '@internal/extension-unaccent',
          entry: 'unaccent',
          subpaths: ['control', 'operation-types', 'pack', 'runtime'],
        },
        {
          dir: 'packages/3-extensions/fuzzystrmatch',
          name: '@internal/extension-fuzzystrmatch',
          entry: 'fuzzystrmatch',
          subpaths: ['control', 'operation-types', 'pack', 'runtime'],
        },
        {
          dir: 'packages/3-extensions/pgcrypto',
          name: '@internal/extension-pgcrypto',
          entry: 'pgcrypto',
          subpaths: ['control', 'operation-types', 'pack', 'runtime'],
        },
      ],
    },
  ],
  [
    '@prisma/orm-extension-supabase',
    {
      dir: 'packages/9-public/@prisma/orm-extension-supabase',
      kind: 'extension',
      packages: [
        {
          dir: 'packages/3-extensions/supabase',
          name: '@internal/extension-supabase',
          entry: '',
        },
      ],
    },
  ],
  [
    '@prisma/orm-extension-arktype-json',
    {
      dir: 'packages/9-public/@prisma/orm-extension-arktype-json',
      kind: 'extension',
      packages: [
        {
          dir: 'packages/3-extensions/arktype-json',
          name: '@internal/extension-arktype-json',
          entry: '',
        },
      ],
    },
  ],
  [
    '@prisma/orm-extension-middleware-cache',
    {
      dir: 'packages/9-public/@prisma/orm-extension-middleware-cache',
      kind: 'extension',
      packages: [
        {
          dir: 'packages/3-extensions/middleware-cache',
          name: '@internal/middleware-cache',
          entry: '',
        },
      ],
    },
  ],
]);

/** Export subpaths that never ship in a shell (test-only surfaces). */
export const excludedSubpaths: readonly RegExp[] = [/^\.\/test(\/|$)/];
