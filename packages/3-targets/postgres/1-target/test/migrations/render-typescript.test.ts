import {
  checkExpression,
  col,
  fn,
  foreignKey,
  lit,
  primaryKey,
  unique,
} from '@internal/sql-relational-core/contract-free';
import { parseNaming } from '@internal/sql-schema-ir/naming';
import { TsExpression } from '@internal/ts-render';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { postgresDataTypes } from '../../src/core/data-types';
import * as opFactoryCalls from '../../src/core/migrations/op-factory-call';
import {
  AddCheckConstraintCall,
  AddColumnCall,
  AddColumnWithTemporaryDefaultCall,
  AddForeignKeyCall,
  AddNativeEnumValueCall,
  AddPrimaryKeyCall,
  AddRequiredColumnToEmptyTableCall,
  AddUniqueCall,
  AlterColumnTypeCall,
  ClearVariantColumnCall,
  CreateExtensionCall,
  CreateIndexCall,
  CreateNativeEnumTypeCall,
  CreatePostgresRlsPolicyCall,
  CreateSchemaCall,
  CreateTableCall,
  DataTransformCall,
  DeleteRowsCall,
  DisableRowLevelSecurityCall,
  DropCheckConstraintCall,
  DropColumnCall,
  DropConstraintCall,
  DropDefaultCall,
  DropExtensionCall,
  DropIndexCall,
  DropNativeEnumTypeCall,
  DropNotNullCall,
  DropPostgresRlsPolicyCall,
  DropSchemaCall,
  DropTableCall,
  EnableRowLevelSecurityCall,
  FillStoredKeyCall,
  FillVariantColumnCall,
  RawSqlCall,
  RemoveStoredKeyCall,
  RemoveStoredValueCall,
  RenameColumnCall,
  RenameConstraintCall,
  RenameIndexCall,
  RenamePostgresRlsPolicyCall,
  RenameSchemaCall,
  RenameStoredKeyCall,
  RenameTableCall,
  ReplaceStoredValueCall,
  SetDefaultCall,
  SetExtensionSchemaCall,
  SetNotNullCall,
  SetTableSchemaCall,
} from '../../src/core/migrations/op-factory-call';
import { renderCallsToTypeScript } from '../../src/core/migrations/render-typescript';
import { PostgresRlsPolicy } from '../../src/core/postgres-rls-policy';
import * as migrationFacade from '../../src/exports/migration';

const SNAPSHOTS_IMPORT_PATH = '../../snapshots';
const FROM_HASH = 'a'.repeat(64);
const TO_HASH = 'b'.repeat(64);
const FROM_HEX = 'a'.repeat(64);
const TO_HEX = 'b'.repeat(64);

const renderTypeScript = (
  calls: Parameters<typeof renderCallsToTypeScript>[0],
  meta: Parameters<typeof renderCallsToTypeScript>[1],
) => renderCallsToTypeScript(calls, meta);

describe('renderCallsToTypeScript (postgres)', () => {
  it('emits contract-JSON imports + fields and Migration<Start, End> header (with-start)', () => {
    const output = renderTypeScript([new CreateSchemaCall('app')], {
      from: FROM_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    expect(output).toContain(
      "import { Migration, MigrationCLI } from '@internal/postgres/migration';",
    );
    expect(output).toContain(
      `import endContract from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract.json' with { type: "json" };`,
    );
    expect(output).toContain(
      `import startContract from '${SNAPSHOTS_IMPORT_PATH}/${FROM_HEX}/contract.json' with { type: "json" };`,
    );
    expect(output).toContain(
      `import type { Contract as End } from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract';`,
    );
    expect(output).toContain(
      `import type { Contract as Start } from '${SNAPSHOTS_IMPORT_PATH}/${FROM_HEX}/contract';`,
    );
    expect(output).toContain('export default class M extends Migration<Start, End> {');
    expect(output).toContain('override readonly startContractJson = startContract;');
    expect(output).toContain('override readonly endContractJson = endContract;');
    expect(output).toContain('override get operations()');
    expect(output).toContain('MigrationCLI.run(import.meta.url, M);');
  });

  it('does NOT emit a describe() method (the base derives it from the contract JSON)', () => {
    const output = renderTypeScript([new DropTableCall('public', 'stale')], {
      from: FROM_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    expect(output).not.toContain('describe()');
    expect(output).not.toContain(`'${FROM_HASH}'`);
    expect(output).not.toContain(`'${TO_HASH}'`);
    expect(output).not.toContain(`"${FROM_HASH}"`);
    expect(output).not.toContain(`"${TO_HASH}"`);
  });

  it('renders the baseline shape for from: null (no start imports, Migration<never, End>)', () => {
    const output = renderTypeScript([new CreateSchemaCall('app')], {
      from: null,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    expect(output).toContain('export default class M extends Migration<never, End> {');
    expect(output).toContain('override readonly endContractJson = endContract;');
    expect(output).toContain(
      `import endContract from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract.json' with { type: "json" };`,
    );
    expect(output).toContain(
      `import type { Contract as End } from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract';`,
    );
    expect(output).not.toContain('startContract');
    expect(output).not.toContain('startContractJson');
    expect(output).not.toContain('describe()');
  });

  it('inlines the operation calls unchanged', () => {
    const output = renderTypeScript([new CreateSchemaCall('app')], {
      from: null,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });
    expect(output).toContain('this.createSchema({ schema: "app" })');
  });

  it('renders a compilable merged import block when from === to (E4)', () => {
    const output = renderTypeScript([new CreateSchemaCall('app')], {
      from: TO_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    expect(output).toContain(
      `import endContract from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract.json' with { type: "json" };`,
    );
    expect(output).toContain(
      `import startContract from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract.json' with { type: "json" };`,
    );
    expect(output).toContain(
      `import type { Contract as End, Contract as Start } from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract';`,
    );
    expect(output).toContain('export default class M extends Migration<Start, End> {');
  });
});

describe('renderCallsToTypeScript (postgres) — facade import surface', () => {
  const policy = new PostgresRlsPolicy({
    naming: parseNaming('p_ab12cd34', 'p'),
    tableName: 'note',
    namespaceId: 'public',
    operation: 'select',
    roles: ['authenticated'],
    using: '(owner_id = auth.uid())',
    permissive: true,
    withCheck: undefined,
  });

  const rawOp = {
    id: 'raw.custom.1',
    label: 'raw custom 1',
    operationClass: 'additive' as const,
    target: { id: 'postgres' as const },
    precheck: [],
    execute: [{ description: 'do thing', sql: 'SELECT 1' }],
    postcheck: [],
  };

  const oneCallPerClass = [
    new CreateTableCall(
      'public',
      'note',
      [
        col('id', 'text', { notNull: true, default: fn('gen_random_uuid()') }),
        col('kind', 'text', { default: lit('draft') }),
        col('owner_id', 'uuid'),
      ],
      [
        primaryKey(['id']),
        foreignKey(['owner_id'], 'user', ['id']),
        unique(['kind']),
        checkExpression('note_kind_check', "kind in ('draft', 'published')"),
      ],
    ),
    new DropTableCall('public', 'stale'),
    new RenameTableCall('public', 'stale', 'archived', []),
    new RenameColumnCall('public', 'archived', 'title', 'heading', []),
    new AddColumnCall('public', 'note', col('nickname', 'text'), postgresDataTypes),
    new DropColumnCall('public', 'note', 'nickname'),
    new AlterColumnTypeCall({
      ownsAutoincrementSequence: false,
      schemaName: 'public',
      tableName: 'note',
      columnName: 'kind',
      type: 'text',
      dataTypes: postgresDataTypes,
    }),
    new SetNotNullCall('public', 'note', 'kind'),
    new DropNotNullCall('public', 'note', 'kind'),
    new SetDefaultCall(
      'public',
      'note',
      col('kind', 'text', { default: lit('draft') }),
      'additive',
    ),
    new DropDefaultCall('public', 'note', 'kind'),
    new AddRequiredColumnToEmptyTableCall('public', 'note', 'title', 'text', postgresDataTypes),
    new AddColumnWithTemporaryDefaultCall(
      'public',
      'note',
      'title',
      'text',
      "''",
      postgresDataTypes,
    ),
    new AddPrimaryKeyCall('public', 'note', 'note_pkey', ['id']),
    new AddForeignKeyCall('public', 'note', {
      name: 'note_owner_fkey',
      columns: ['owner_id'],
      references: { schema: 'auth', table: 'users', columns: ['id'] },
    }),
    new AddUniqueCall('public', 'note', 'note_kind_key', ['kind']),
    new AddCheckConstraintCall(
      'public',
      'note',
      'note_kind_check',
      `"kind" IN ('draft')`,
      undefined,
    ),
    new DropCheckConstraintCall('public', 'note', 'note_kind_check'),
    new RenameConstraintCall(
      'public',
      'note',
      'checkConstraint',
      'note_kind_check_0a1b2c3d',
      'note_kind_check_1b2c3d4e',
    ),
    new RenameConstraintCall('public', 'note', 'unique', 'note_kind_key', 'Note_kind_key'),
    new CreateIndexCall('public', 'note', 'note_kind_idx', { columns: ['kind'] }),
    new RenameIndexCall('public', 'note', 'note_kind_old_idx', 'note_kind_idx'),
    new DropIndexCall('public', 'note', 'note_kind_idx'),
    new DropConstraintCall('public', 'note', 'note_kind_key'),
    new RawSqlCall(rawOp),
    new CreateExtensionCall('public', 'citext'),
    new SetExtensionSchemaCall('citext', 'app'),
    new DropExtensionCall('app', 'citext'),
    new CreateSchemaCall('app'),
    new SetTableSchemaCall('public', 'note', 'app'),
    new RenameSchemaCall('app', 'application'),
    new DropSchemaCall('legacy'),
    new ReplaceStoredValueCall('public', 'note', 'kind', 'a', 'b', false),
    new RemoveStoredValueCall('public', 'note', 'tags', 'x', true),
    new RenameStoredKeyCall('public', 'note', 'body', '$.a', 'b'),
    new RemoveStoredKeyCall('public', 'note', 'body', '$.a'),
    new FillStoredKeyCall('public', 'note', 'body', '$.a', 1),
    new FillVariantColumnCall(
      'public',
      'note',
      'kind',
      { discriminatorColumn: 'type', values: ['bug'] },
      'x',
    ),
    new ClearVariantColumnCall('public', 'note', 'kind', {
      discriminatorColumn: 'type',
      values: ['bug'],
    }),
    new DeleteRowsCall('public', 'note', 'kind', 'a'),
    new CreateNativeEnumTypeCall('public', 'mood', ['happy']),
    new DropNativeEnumTypeCall('public', 'mood'),
    new AddNativeEnumValueCall('public', 'mood', 'grumpy'),
    new EnableRowLevelSecurityCall('public', 'note'),
    new CreatePostgresRlsPolicyCall('public', 'note', policy),
    new RenamePostgresRlsPolicyCall('public', 'note', 'p_old', 'p_new'),
    new DropPostgresRlsPolicyCall('public', 'note', 'p_stale'),
    new DisableRowLevelSecurityCall('public', 'note'),
    new DataTransformCall('backfill titles', 'check slot', 'run slot'),
  ];

  it('the fixture list covers every op-factory-call class (a new class must be added here)', () => {
    const moduleMembers: unknown[] = Object.values(opFactoryCalls);
    const allCallClasses = moduleMembers.filter(
      (value): value is abstract new () => TsExpression =>
        typeof value === 'function' && value.prototype instanceof TsExpression,
    );
    const covered = new Set(oneCallPerClass.map((call) => call.constructor));
    const missing = allCallClasses.filter((cls) => !covered.has(cls)).map((cls) => cls.name);
    expect(missing).toEqual([]);
  });

  it('imports every package name from the module the config names, for every op-factory-call class', () => {
    const output = renderTypeScript([...oneCallPerClass, ...sqlTextCalls, ...fallbackOnlyCalls], {
      from: FROM_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: '@acme/orm-db/migration',
    });
    const packageImports = [...output.matchAll(/from '([^']+)'/g)]
      .map(([, module]) => module ?? '')
      .filter((module) => !module.startsWith('.'));

    expect(packageImports).toEqual(['@acme/orm-db/migration']);
  });

  it('every symbol a rendered migration imports from the facade is actually exported by it', () => {
    const output = renderTypeScript(oneCallPerClass, {
      from: FROM_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    const facadeImport = output.match(
      /import\s*\{([\s\S]*?)\}\s*from\s*'@internal\/postgres\/migration';/,
    );
    expect(facadeImport).not.toBeNull();
    const importedNames = (facadeImport?.[1] ?? '')
      .split(',')
      .map((entry) =>
        entry
          .trim()
          .replace(/^type\s+/, '')
          .replace(/\s+as\s+.*$/, ''),
      )
      .filter((name) => name.length > 0);
    expect(importedNames.length).toBeGreaterThan(2);

    for (const name of importedNames) {
      expect(
        Object.hasOwn(migrationFacade, name),
        `@internal/postgres/migration must export "${name}" — the renderer emits an import for it in generated migration.ts files`,
      ).toBe(true);
    }
  });

  function facadeImportNames(output: string): string[] {
    const facadeImport = output.match(
      /import\s*\{([\s\S]*?)\}\s*from\s*'@internal\/postgres\/migration';/,
    );
    return (facadeImport?.[1] ?? '').split(',').map((entry) => entry.trim());
  }

  const sqlTextCalls = [
    new AddColumnCall(
      'public',
      'note',
      col('created', 'timestamptz', { default: fn('now()') }),
      postgresDataTypes,
    ),
    new SetDefaultCall(
      'public',
      'note',
      col('created', 'timestamptz', { default: fn('now()') }),
      'additive',
    ),
    new CreateIndexCall('public', 'note', 'note_kind_idx', { columns: ['kind'] }, { where: 'x' }),
    new AlterColumnTypeCall({
      ownsAutoincrementSequence: false,
      schemaName: 'public',
      tableName: 'note',
      columnName: 'kind',
      type: 'int4',
      using: { kind: 'sql', sql: '"kind"::int4' },
      dataTypes: postgresDataTypes,
    }),
  ];

  const fallbackOnlyCalls = [
    new AddCheckConstraintCall(
      'public',
      'note',
      'note_kind_check',
      '  "kind" IN (\'draft\')',
      undefined,
    ),
    new CreateIndexCall(
      'public',
      'note',
      'note_kind_idx',
      { expression: 'lower(kind)\r\n, id' },
      { where: '"kind" <> \'\u2028\'' },
    ),
  ];

  it.each(
    [...oneCallPerClass, ...sqlTextCalls, ...fallbackOnlyCalls].map((call) => ({
      name: call.constructor.name,
      call,
    })),
  )('$name imports sql exactly when it prints a sql template', ({ call }) => {
    const output = renderTypeScript([call], {
      from: null,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });
    const body = output.slice(output.indexOf('export default class'));

    expect(facadeImportNames(output).includes('sql')).toBe(/\bsql`/.test(body));
  });

  it('prints sql templates and imports sql for the calls that hold SQL text', () => {
    const printingCalls = [...oneCallPerClass, ...sqlTextCalls, ...fallbackOnlyCalls].filter(
      (call) =>
        /\bsql`/.test(
          renderTypeScript([call], {
            from: null,
            to: TO_HASH,
            snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
            migrationModule: workspaceMigrationModule.postgres,
          }),
        ),
    );
    expect(printingCalls.map((call) => call.constructor.name)).toEqual([
      'CreateTableCall',
      'AddColumnWithTemporaryDefaultCall',
      'AddCheckConstraintCall',
      'CreatePostgresRlsPolicyCall',
      'AddColumnCall',
      'SetDefaultCall',
      'CreateIndexCall',
      'AlterColumnTypeCall',
    ]);
  });

  it('a migration containing a data transform imports endContract exactly once', () => {
    const output = renderTypeScript(oneCallPerClass, {
      from: FROM_HASH,
      to: TO_HASH,
      snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
      migrationModule: workspaceMigrationModule.postgres,
    });

    const endContractImportLines = output
      .split('\n')
      .filter((line) => line.startsWith('import') && line.includes('endContract'));
    expect(endContractImportLines).toEqual([
      `import endContract from '${SNAPSHOTS_IMPORT_PATH}/${TO_HEX}/contract.json' with { type: "json" };`,
    ]);
  });

  it('RLS ops render as migration methods, not free-function calls', () => {
    const output = renderTypeScript(
      [
        new EnableRowLevelSecurityCall('public', 'note'),
        new CreatePostgresRlsPolicyCall('public', 'note', policy),
        new RenamePostgresRlsPolicyCall('public', 'note', 'p_old', 'p_new'),
        new DropPostgresRlsPolicyCall('public', 'note', 'p_stale'),
        new DisableRowLevelSecurityCall('public', 'note'),
      ],
      {
        from: null,
        to: TO_HASH,
        snapshotsImportPath: SNAPSHOTS_IMPORT_PATH,
        migrationModule: workspaceMigrationModule.postgres,
      },
    );

    expect(output).toContain('this.enableRowLevelSecurity({ schema: "public", table: "note" })');
    expect(output).toContain('this.createRlsPolicy({ schema: "public", table: "note", policy: {');
    expect(output).toContain(
      'this.renameRlsPolicy({ schema: "public", table: "note", from: "p_old", to: "p_new" })',
    );
    expect(output).toContain(
      'this.dropRlsPolicy({ schema: "public", table: "note", policy: "p_stale" })',
    );
    expect(output).toContain('this.disableRowLevelSecurity({ schema: "public", table: "note" })');
  });
});

describe('CreateIndexCall rendering of ordered columns', () => {
  it('writes an object column as an object literal with name, direction and nulls in that order', () => {
    const call = new CreateIndexCall('public', 'note', 'note_ordered_idx', {
      columns: ['kind', { nulls: 'last', direction: 'desc', name: 'created' }],
    });
    expect(call.renderTypeScript()).toContain(
      'columns: ["kind", { name: "created", direction: "desc", nulls: "last" }]',
    );
  });
});

describe('CreateIndexCall with operator classes', () => {
  it('writes them beside the columns', () => {
    const call = new CreateIndexCall('public', 'note', 'note_tags_idx', {
      columns: ['tags'],
      opclasses: { tags: 'jsonb_path_ops' },
    });
    expect(call.renderTypeScript()).toContain(
      'columns: ["tags"], opclasses: { tags: "jsonb_path_ops" }',
    );
  });

  it('refuses a class for a column the index does not have', () => {
    expect(
      () =>
        new CreateIndexCall('public', 'note', 'note_tags_idx', {
          columns: ['tags'],
          opclasses: { tag: 'jsonb_path_ops' },
        }),
    ).toThrow(expect.objectContaining({ code: 'CONTRACT.INDEX_INVALID' }));
  });
});
