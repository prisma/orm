// The decisions of the audit. `build-audit.mjs` joins them with the import census and writes ../audit.md.
// Each rule is [pattern, decision, reason]; the first rule whose pattern matches a path decides it.

export const gaPackages = [
  '@prisma/orm-postgres',
  '@prisma/orm-framework',
  '@prisma/orm-family-sql',
  '@prisma/orm-target-postgres',
  '@prisma/orm-toolchain',
  '@prisma/orm-extension-pgvector',
  '@prisma/orm-extension-postgis',
  '@prisma/orm-extension-arktype-json',
  '@prisma/orm-postgres-contrib',
  '@prisma/orm-extension-middleware-cache',
  '@prisma/orm-better-auth',
];

const own = 'the facade’s own code';
const stored = 'files that earlier releases wrote into users’ repositories import it';

/** Rules for every facade. Written for `@prisma/orm-postgres`; the same list of forwarded platform paths applies to the others. */
export const facadeRules = [
  [
    /^internal\//,
    'remove',
    'named "internal"; the parts the Supabase extension uses get Early Access names on `runtime` and `static`',
  ],
  [
    /^(config|contract-builder|control|runtime|serverless|static)$/,
    'keep',
    `${own}: what an application imports to configure, define a contract, connect and query`,
  ],
  [/^contract-types$/, 'keep', `${own}: the one module a generated \`contract.d.ts\` imports`],
  [/^migration$/, 'keep', `${own}: the module a generated migration file imports`],
  [/^init$/, 'keep', `${own}: \`prisma orm init\` loads it by name`],
  [/^(family|target)$/, 'keep', `${own}: the pack a TypeScript contract names`],
  [/^utils(\/|$)/, 'remove', 'general helpers; no application needs Prisma for them'],
  [/^family-runtime\/internal\//, 'remove', 'named "internal"; no application imports it'],
  [/^contract\/types$/, 'keep', stored],
  [/^family-contract\/types$/, 'keep', stored],
  [/^target\/(codec-types|operation-types)$/, 'keep', stored],
  [/^target\/migration$/, 'keep', stored],
  [
    /^(target\/planner-target-details|family\/control)$/,
    'keep',
    'a generated migration file of a contract space imports it',
  ],
  [/^adapter\/column-types$/, 'keep', 'a TypeScript contract imports its column types; documented'],
  [/^target\/full-text$/, 'keep', 'full-text search in queries; documented'],
  [
    /^target\/codec-ids$/,
    'keep',
    'an application names a codec id when it passes a typed raw parameter; documented',
  ],
  [
    /^target\/runtime$/,
    'keep',
    'an application that loads its contract in the browser or a worker uses the contract serializer',
  ],
  [
    /^orm-client$/,
    'keep',
    'the types an application names for collections and query results; documented',
  ],
  [
    /^family-runtime$/,
    'keep',
    'middleware, transactions and execution types an application names; documented',
  ],
  [/^builder\/(types|runtime)$/, 'keep', 'the SQL builder’s types and entry; documented'],
  [
    /^components\/runtime$/,
    'keep',
    'the types an application names when it writes middleware; documented',
  ],
  [/^vite-plugin-contract-emit$/, 'keep', 'the Vite plugin; documented'],
  [
    /^migration-tools\/(aggregate|hash|io|spaces)$/,
    'keep',
    'an application that checks its own migrations or stages an extension’s migrations reads the on-disk format (the decision record on the published packages)',
  ],
  [
    /^(adapter|driver|target)\/control$/,
    'remove',
    'parts of a control stack built by hand; `control` gives the assembled client',
  ],
  [
    /^relational-core\/expression$/,
    'remove',
    'it forwards 54 names to give an application one, `param`, which gives a raw SQL value its codec; the facade’s `runtime` re-exports `param` instead',
  ],
  [
    /^driver\/runtime$/,
    'remove',
    'a facade wires its own driver, which wraps every pool and client it is given, so an application never calls `suppressIdleConnectionErrors`; code that holds a pool outside a driver imports it from `@prisma/orm-framework/utils/suppress-idle-connection-errors`',
  ],
  [
    /^contract\/enum-accessor$/,
    'remove',
    'an application names an enum’s value union as `(typeof accessor.values)[number]` and narrows a value with the accessor’s `has`; the helper types are an extension author’s, in the framework package',
  ],
  [
    /./,
    'remove',
    'no application, generator or document uses it; an extension author imports the platform package',
  ],
];

const harness =
  'only an end-to-end test harness imports it; an earlier census counted the harness as a generated file because it sits in a `migrations/` folder';

/** Rules for one facade, applied before `facadeRules`. */
export const facadeOverrides = {
  '@prisma/orm-mysql': [
    [/^adapter\/codec-types$/, 'keep', `${stored}: a migration snapshot’s \`contract.d.ts\``],
  ],
  '@prisma/orm-mariadb': [
    [/^adapter\/codec-types$/, 'keep', `${stored}: a migration snapshot’s \`contract.d.ts\``],
  ],
  '@prisma/orm-mongo': [
    [/^family-contract$/, 'keep', `${stored}: a migration snapshot’s \`contract.d.ts\``],
  ],
  '@prisma/orm-sqlite': [
    [
      /^adapter\/codec-types$/,
      'keep',
      `${stored}: every SQLite \`contract.d.ts\` from rc.1 to rc.24 imports it, and a migration snapshot copies that import; no such snapshot is committed here, so the census cannot see it`,
    ],
    [/^(components\/control|schema-ir\/types|target\/data-types)$/, 'remove', harness],
  ],
};

/** Per-package overrides for the platform and extension packages, applied before the evidence-based default. */
export const overrides = {
  '@prisma/orm-family-sql': [
    [
      /^runtime\/internal\/prepared-query$/,
      'rename',
      'named "internal"; the Supabase extension needs it, so its exports move to `runtime` with the Early Access prefix',
    ],
    [
      /^contract\/normal-form$/,
      'keep',
      'Composer imports it: its import of the facades\u2019 removed `family-contract/canonicalization-hooks` moves here, the module\u2019s name since prisma/orm#31203',
    ],
  ],
  '@prisma/orm-framework': [
    [
      /^utils\/internal-error$/,
      'rename',
      'named "internal"; it is now `utils/invariant-error`, and its `InternalError` class `InvariantError`',
    ],
  ],
  '@prisma/orm-toolchain': [
    [
      /^cli-telemetry\/sender$/,
      'keep',
      'the `prisma orm` commands start it as a separate process by resolving this path at run time; it exports no names',
    ],
  ],
  '@prisma/orm-target-postgres': [
    [
      /^target\/prisma7-binding$/,
      'keep',
      'the PostgreSQL facade’s Prisma 7 config imports it across the package boundary',
    ],
  ],
};
