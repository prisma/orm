// The decisions of the audit. `build-audit.mjs` joins them with the import census and writes ../audit.md.
// Each rule is [pattern, decision, reason, claim?]; the first rule whose pattern matches a path decides it.
// A rule whose reason says no application uses the path carries `claimsNoApplication`, and `build-audit.mjs` refuses it on a row whose census shows one.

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
export const claimsNoApplication = 'claims no application';
export const claimsNoUser = 'claims no user';
/** The mark of a removing rule whose reason makes no claim about who uses the path. */
export const claimsNothing = 'claims nothing about users';
const unusedByApplications =
  'no application, generated file or current document uses it (release notes and upgrade guides may name it); an extension author imports the platform package';
/** The reason that claims nothing outside a package uses a path; `build-audit.mjs` refuses it on a row with any evidence. */
export const unusedOutside = 'nothing outside its own package imports it';
const stored = 'files that earlier releases wrote into users’ repositories import it';

/** Rules for every facade. Written for `@prisma/orm-postgres`; the same list of forwarded platform paths applies to the others. */
export const facadeRules = [
  [
    /^internal\//,
    'remove',
    'named "internal"; the parts the Supabase extension uses get Early Access names on `runtime` and `static`',
    claimsNothing,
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
  [
    /^utils\/structured-error$/,
    'remove',
    'applications recognise a Prisma error with `isStructuredError`, which the facade’s `runtime` re-exports; the docs site’s error reference moves there',
    claimsNothing,
  ],
  [
    /^utils(\/|$)/,
    'remove',
    'general helpers; no application needs Prisma for them',
    claimsNoApplication,
  ],
  [
    /^family-runtime\/internal\//,
    'remove',
    'named "internal"; no application imports it',
    claimsNoApplication,
  ],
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
    claimsNothing,
  ],
  [
    /^relational-core\/expression$/,
    'remove',
    'it forwards 54 names to give an application one, `param`, which gives a raw SQL value its codec; the facade’s `runtime` re-exports `param` instead',
    claimsNothing,
  ],
  [
    /^driver\/runtime$/,
    'remove',
    'a facade wires its own driver, which wraps every pool and client it is given, so an application that queries through the facade never calls `suppressIdleConnectionErrors`. The control plane, which holds pools outside a driver, calls it; it imports it from this path today, and TML-3993 moves that import to `@prisma/orm-framework/utils/suppress-idle-connection-errors`, which publishes the same module',
    claimsNothing,
  ],
  [
    /^contract\/enum-accessor$/,
    'remove',
    'an application names an enum’s value union as `(typeof accessor.values)[number]` and narrows a value with the accessor’s `has`; the helper types are an extension author’s, in the framework package',
    claimsNothing,
  ],
  [
    /^relational-core\/ast$/,
    'keep',
    'a middleware that rewrites a query builds its AST nodes; the docs site’s middleware pages import them',
  ],
  [/./, 'remove', unusedByApplications, claimsNoApplication],
];

const harness =
  'only an end-to-end test harness imports it; an earlier census counted the harness as a generated file because it sits in a `migrations/` folder';

/** Rules for one facade, applied before `facadeRules`. */
export const facadeOverrides = {
  '@prisma/orm-postgres': [
    [
      /^family-contract\/canonicalization-hooks$/,
      'remove',
      'Composer imports it; the module is `contract/normal-form` in this release, so that import moves to `@prisma/orm-family-sql/contract/normal-form`',
      claimsNothing,
    ],
  ],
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
    [
      /^(components\/control|schema-ir\/types|target\/data-types)$/,
      'remove',
      harness,
      claimsNoApplication,
    ],
  ],
};

/** Per-package overrides for the platform and extension packages, applied before the evidence-based default. */
export const overrides = {
  '@prisma/orm-family-sql': [
    [
      /^contract-psl$/,
      'remove',
      'only our own packages call the PSL interpreter; outside code emits through the control client, with `prismaContract` from `contract-psl/provider` as its contract source',
      claimsNoApplication,
    ],
    [
      /^runtime\/internal\/prepared-query$/,
      'rename',
      'named "internal"; the Supabase extension needs it, so its exports move to `runtime` with the Early Access prefix',
    ],
    [
      /^contract\/normal-form$/,
      'keep',
      'an extension or tool author needs it: a tool that compares a contract with what a database holds needs the family\u2019s normal form of storage. Composer is the evidence: its import of the facades\u2019 removed `family-contract/canonicalization-hooks` moves here',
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
      /^emitter$/,
      'remove',
      'only our own commands use it, inside the toolchain; the control client in `cli/control-api` is the published way to emit',
      claimsNoApplication,
    ],
    [
      /^cli-telemetry$/,
      'remove',
      'only our own commands use it, inside the toolchain; outside code cannot start its sender, which has no published path',
      claimsNoApplication,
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
