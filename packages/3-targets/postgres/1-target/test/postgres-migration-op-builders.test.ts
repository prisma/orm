import { type Contract as FrameworkContract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import type {
  ExecuteRequestLowerer,
  SqlControlAdapter,
} from '@internal/family-sql/control-adapter';
import type { ControlStack } from '@internal/framework-components/control';
import { SqlExpression } from '@internal/sql-contract/sql-expression';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { DdlColumn, DdlTableConstraint } from '@internal/sql-relational-core/ast';
import {
  checkExpression,
  col,
  fn,
  lit,
  type SqlTextInput,
} from '@internal/sql-relational-core/contract-free';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { alterColumnTypeAction, alterTable } from '../src/contract-free/ddl';
import { postgresDataTypes } from '../src/core/data-types';
import {
  DropSchemaCall,
  RemoveStoredValueCall,
  RenameSchemaCall,
  ReplaceStoredValueCall,
  SetTableSchemaCall,
} from '../src/core/migrations/op-factory-call';
import type { AlterColumnTypeClass } from '../src/core/migrations/operations/columns';
import type { DataTransformOptions } from '../src/core/migrations/operations/data-transform';
import type { CreateIndexExtras } from '../src/core/migrations/operations/indexes';
import type { ForeignKeySpec } from '../src/core/migrations/operations/shared';
import type { PostgresPlanTargetDetails } from '../src/core/migrations/planner-target-details';
import { PostgresMigration } from '../src/core/migrations/postgres-migration';
import type { RenderedRlsPolicyLiteral } from '../src/core/postgres-rls-policy';
import type { Contract } from './fixtures/namespaced-contract.d';
import contractJson from './fixtures/namespaced-contract.json' with { type: 'json' };

type Op = SqlMigrationPlanOperation<PostgresPlanTargetDetails>;

/**
 * Exposes every protected op-builder method of `PostgresMigration` as a
 * public method so tests outside the class hierarchy can call them directly.
 * Each wrapper's parameter type is copied verbatim from the corresponding
 * protected method in `postgres-migration.ts`.
 */
class ExposedMigration extends PostgresMigration<Contract, Contract> {
  override readonly endContractJson = contractJson;
  override get operations() {
    return [];
  }

  callDataTransform(
    contract: FrameworkContract<SqlStorage>,
    name: string,
    options: DataTransformOptions,
  ): Promise<Op> {
    return this.dataTransform(contract, name, options);
  }

  callCreateTable(options: {
    readonly schema: string;
    readonly table: string;
    readonly ifNotExists?: boolean;
    readonly columns: readonly DdlColumn[];
    readonly constraints?: readonly DdlTableConstraint[];
  }): Promise<Op> {
    return this.createTable(options);
  }

  callCreateSchema(options: {
    readonly schema: string;
    readonly ifNotExists?: boolean;
  }): Promise<Op> {
    return this.createSchema(options);
  }

  callCreateNativeEnumType(options: {
    readonly schema: string;
    readonly typeName: string;
    readonly members: readonly string[];
  }): Promise<Op> {
    return this.createNativeEnumType(options);
  }

  callDropNativeEnumType(options: {
    readonly schema: string;
    readonly typeName: string;
  }): Promise<Op> {
    return this.dropNativeEnumType(options);
  }

  callAddNativeEnumValue(options: {
    readonly schema: string;
    readonly typeName: string;
    readonly value: string;
  }): Promise<Op> {
    return this.addNativeEnumValue(options);
  }

  callAddColumn(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: DdlColumn;
  }): Promise<Op> {
    return this.addColumn(options);
  }

  callAddPrimaryKey(options: {
    readonly schema: string;
    readonly table: string;
    readonly constraint: string;
    readonly columns: readonly string[];
  }): Promise<Op> {
    return this.addPrimaryKey(options);
  }

  callAddUnique(options: {
    readonly schema: string;
    readonly table: string;
    readonly constraint: string;
    readonly columns: readonly string[];
  }): Promise<Op> {
    return this.addUnique(options);
  }

  callAddForeignKey(options: {
    readonly schema: string;
    readonly table: string;
    readonly foreignKey: ForeignKeySpec;
  }): Promise<Op> {
    return this.addForeignKey(options);
  }

  callAddCheckConstraint(options: {
    readonly schema: string;
    readonly table: string;
    readonly constraint: string;
    readonly expression: SqlTextInput;
  }): Promise<Op> {
    return this.addCheckConstraint(options);
  }

  callDropCheckConstraint(options: {
    readonly schema: string;
    readonly table: string;
    readonly constraint: string;
  }): Promise<Op> {
    return this.dropCheckConstraint(options);
  }

  callDropConstraint(options: {
    readonly schema: string;
    readonly table: string;
    readonly constraint: string;
    readonly kind?: 'foreignKey' | 'unique' | 'primaryKey';
  }): Promise<Op> {
    return this.dropConstraint(options);
  }

  callDropTable(options: { readonly schema: string; readonly table: string }): Promise<Op> {
    return this.dropTable(options);
  }

  callSetTableSchema(options: {
    readonly schema?: string;
    readonly table: string;
    readonly to: string;
  }): Promise<Op> {
    return this.setTableSchema(options);
  }

  callRenameSchema(options: { readonly schema: string; readonly to: string }): Promise<Op> {
    return this.renameSchema(options);
  }

  callDropSchema(options: { readonly schema: string }): Promise<Op> {
    return this.dropSchema(options);
  }

  callReplaceStoredValue(options: {
    readonly schema?: string;
    readonly table: string;
    readonly column: string;
    readonly from: string | number;
    readonly to: string | number;
    readonly many?: boolean;
  }): Promise<Op> {
    return this.replaceStoredValue(options);
  }

  callRemoveStoredValue(options: {
    readonly schema?: string;
    readonly table: string;
    readonly column: string;
    readonly value: string | number;
    readonly many?: boolean;
  }): Promise<Op> {
    return this.removeStoredValue(options);
  }

  callDropColumn(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
  }): Promise<Op> {
    return this.dropColumn(options);
  }

  callAlterColumnType(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
    readonly type: string;
    readonly raw?: true;
    readonly using?: SqlTextInput;
    readonly operationClass?: AlterColumnTypeClass;
  }): Promise<Op> {
    return this.alterColumnType(options);
  }

  callAddColumnWithTemporaryDefault(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
    readonly type: string;
    readonly temporaryDefault: SqlTextInput;
  }): Promise<Op> {
    return this.addColumnWithTemporaryDefault(options);
  }

  callSetNotNull(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
  }): Promise<Op> {
    return this.setNotNull(options);
  }

  callDropNotNull(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
  }): Promise<Op> {
    return this.dropNotNull(options);
  }

  callSetDefault(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: DdlColumn;
  }): Promise<Op> {
    return this.setDefault(options);
  }

  callDropDefault(options: {
    readonly schema: string;
    readonly table: string;
    readonly column: string;
  }): Promise<Op> {
    return this.dropDefault(options);
  }

  callCreateIndex(options: {
    readonly schema: string;
    readonly table: string;
    readonly index: string;
    readonly columns: readonly string[];
    readonly extras?: Omit<CreateIndexExtras, 'where'> & { readonly where?: SqlTextInput };
  }): Promise<Op> {
    return this.createIndex(options);
  }

  callCreateExpressionIndex(options: {
    readonly schema: string;
    readonly table: string;
    readonly index: string;
    readonly expression: SqlTextInput;
    readonly extras?: Omit<CreateIndexExtras, 'where'> & { readonly where?: SqlTextInput };
  }): Promise<Op> {
    return this.createIndex(options);
  }

  callCreateRlsPolicy(options: {
    readonly schema: string;
    readonly table: string;
    readonly policy: Omit<RenderedRlsPolicyLiteral, 'using' | 'withCheck'> & {
      readonly using?: SqlTextInput;
      readonly withCheck?: SqlTextInput;
    };
  }): Promise<Op> {
    return this.createRlsPolicy(options);
  }

  callDropIndex(options: {
    readonly schema: string;
    readonly table: string;
    readonly index: string;
  }): Promise<Op> {
    return this.dropIndex(options);
  }

  callInstallExtension(options: {
    readonly extensionName: string;
    readonly invariantId: string;
    readonly id: string;
    readonly label?: string;
  }): Promise<Op> {
    return this.installExtension(options);
  }
}

// The raw JSON fixture import is not structurally assignable to the branded
// Contract type (NamespaceId brand, etc). The dataTransform case throws
// MIGRATION.POSTGRES_CONTROL_STACK_MISSING before ever reading the contract,
// so a blindCast fixture value is sufficient — no live serializer/deserializer
// seam is needed here.
const contract = blindCast<
  FrameworkContract<SqlStorage>,
  'raw JSON fixture import; dataTransform throws before reading the contract'
>(contractJson);

// ============================================================================
// (A) No ControlStack: every op-builder throws
// MIGRATION.POSTGRES_CONTROL_STACK_MISSING synchronously.
// ============================================================================

const cases: ReadonlyArray<{
  readonly name: string;
  readonly run: (m: ExposedMigration) => unknown;
}> = [
  {
    name: 'dataTransform',
    run: (m) =>
      m.callDataTransform(contract, 'backfill', {
        run: () => {
          throw new Error('unreachable: dataTransform factory never runs without a stack');
        },
      }),
  },
  {
    name: 'createTable',
    run: (m) =>
      m.callCreateTable({ schema: 'public', table: 'widget', columns: [col('id', 'integer')] }),
  },
  { name: 'createSchema', run: (m) => m.callCreateSchema({ schema: 'reporting' }) },
  {
    name: 'setTableSchema',
    run: (m) => m.callSetTableSchema({ schema: 'billing', table: 'invoice', to: 'finance' }),
  },
  { name: 'renameSchema', run: (m) => m.callRenameSchema({ schema: 'billing', to: 'finance' }) },
  { name: 'dropSchema', run: (m) => m.callDropSchema({ schema: 'billing' }) },
  {
    name: 'createNativeEnumType',
    run: (m) =>
      m.callCreateNativeEnumType({ schema: 'public', typeName: 'color', members: ['red'] }),
  },
  {
    name: 'dropNativeEnumType',
    run: (m) => m.callDropNativeEnumType({ schema: 'public', typeName: 'color' }),
  },
  {
    name: 'addNativeEnumValue',
    run: (m) => m.callAddNativeEnumValue({ schema: 'public', typeName: 'color', value: 'blue' }),
  },
  {
    name: 'addColumn',
    run: (m) => m.callAddColumn({ schema: 'public', table: 'widget', column: col('name', 'text') }),
  },
  {
    name: 'addPrimaryKey',
    run: (m) =>
      m.callAddPrimaryKey({
        schema: 'public',
        table: 'widget',
        constraint: 'widget_pkey',
        columns: ['id'],
      }),
  },
  {
    name: 'addUnique',
    run: (m) =>
      m.callAddUnique({
        schema: 'public',
        table: 'widget',
        constraint: 'widget_name_key',
        columns: ['name'],
      }),
  },
  {
    name: 'addForeignKey',
    run: (m) =>
      m.callAddForeignKey({
        schema: 'public',
        table: 'widget',
        foreignKey: {
          name: 'widget_owner_fk',
          columns: ['owner_id'],
          references: { schema: 'public', table: 'user', columns: ['id'] },
        },
      }),
  },
  {
    name: 'addCheckConstraint',
    run: (m) =>
      m.callAddCheckConstraint({
        schema: 'public',
        table: 'widget',
        constraint: 'widget_status_check',
        expression: `"status" IN ('active', 'inactive')`,
      }),
  },
  {
    name: 'dropCheckConstraint',
    run: (m) =>
      m.callDropCheckConstraint({
        schema: 'public',
        table: 'widget',
        constraint: 'widget_status_check',
      }),
  },
  {
    name: 'dropConstraint',
    run: (m) =>
      m.callDropConstraint({ schema: 'public', table: 'widget', constraint: 'widget_name_key' }),
  },
  { name: 'dropTable', run: (m) => m.callDropTable({ schema: 'public', table: 'widget' }) },
  {
    name: 'dropColumn',
    run: (m) => m.callDropColumn({ schema: 'public', table: 'widget', column: 'name' }),
  },
  {
    name: 'alterColumnType',
    run: (m) =>
      m.callAlterColumnType({
        schema: 'public',
        table: 'widget',
        column: 'name',
        type: 'text',
      }),
  },
  {
    name: 'setNotNull',
    run: (m) => m.callSetNotNull({ schema: 'public', table: 'widget', column: 'name' }),
  },
  {
    name: 'dropNotNull',
    run: (m) => m.callDropNotNull({ schema: 'public', table: 'widget', column: 'name' }),
  },
  {
    name: 'setDefault',
    run: (m) =>
      m.callSetDefault({
        schema: 'public',
        table: 'widget',
        column: col('name', 'text', { default: lit('unnamed') }),
      }),
  },
  {
    name: 'dropDefault',
    run: (m) => m.callDropDefault({ schema: 'public', table: 'widget', column: 'name' }),
  },
  {
    name: 'createIndex',
    run: (m) =>
      m.callCreateIndex({
        schema: 'public',
        table: 'widget',
        index: 'widget_name_idx',
        columns: ['name'],
      }),
  },
  {
    name: 'dropIndex',
    run: (m) => m.callDropIndex({ schema: 'public', table: 'widget', index: 'widget_name_idx' }),
  },
  {
    name: 'installExtension',
    run: (m) =>
      m.callInstallExtension({
        extensionName: 'pgcrypto',
        invariantId: 'ext.pgcrypto',
        id: 'ext.pgcrypto',
      }),
  },
];

describe('PostgresMigration op-builder methods without a ControlStack', () => {
  it.each(cases)(
    '$name throws MIGRATION.POSTGRES_CONTROL_STACK_MISSING synchronously',
    ({ name, run }) => {
      const m = new ExposedMigration();
      expect(() => run(m)).toThrow(
        expect.objectContaining({
          name: 'CliStructuredError',
          code: 'MIGRATION.POSTGRES_CONTROL_STACK_MISSING',
          message: `PostgresMigration.${name} requires a control adapter`,
          meta: { operation: name },
        }),
      );
    },
  );
});

// ============================================================================
// (B) With a ControlStack: the op-builder lowers to a real op shape.
// ============================================================================

function countingLowerer(): ExecuteRequestLowerer {
  let counter = 0;
  return {
    lower: () => ({ sql: 'UNUSED', params: [] }),
    renderColumnDefault: async () => '',
    lowerToExecuteRequest: async () => {
      counter += 1;
      return { sql: `LOWERED ${counter}`, params: [`p${counter}`] };
    },
  };
}

function fakeControlStack(): ControlStack<'sql', 'postgres'> {
  const adapter = countingLowerer() as unknown as SqlControlAdapter<'postgres'>;
  return {
    target: { id: 'postgres' },
    adapter: { id: 'postgres-test', create: () => adapter, dataTypes: postgresDataTypes },
    extensions: [],
  } as unknown as ControlStack<'sql', 'postgres'>;
}

describe('PostgresMigration op-builder methods with a ControlStack', () => {
  it('createTable lowers to an additive create-table operation', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callCreateTable({
      schema: 'public',
      table: 'widget',
      columns: [col('id', 'integer', { notNull: true })],
    });

    expect(op.id).toBe('table.widget');
    expect(op.operationClass).toBe('additive');
    expect(op.execute[0]?.description).toBe('create table "widget"');
    expect(typeof op.execute[0]?.sql).toBe('string');
  });

  it('addColumn lowers to an additive add-column operation', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callAddColumn({
      schema: 'public',
      table: 'widget',
      column: col('name', 'text'),
    });

    expect(op.id).toBe('column.public.widget.name');
    expect(op.operationClass).toBe('additive');
    expect(op.execute[0]?.description).toBe('add column "name"');
    expect(typeof op.execute[0]?.sql).toBe('string');
  });

  it('setDefault refuses the options an earlier version wrote, naming the column and the rewrite', () => {
    const m = new ExposedMigration(fakeControlStack());
    const earlier = {
      schema: 'public',
      table: 'Box',
      column: 'changed',
      defaultSql: 'DEFAULT 2',
      operationClass: 'widening',
    } as unknown as Parameters<ExposedMigration['callSetDefault']>[0];

    expect(() => m.callSetDefault(earlier)).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.OPERATION_OPTION_REMOVED',
        message:
          '`setDefault` in migration.ts passes `defaultSql`, which this version no longer reads, for column "changed" of table "Box"',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Pass the column as `col(name, type, { default, codecRef })`, with its default written as `lit(value)` or `fn(expression)`, in place of its name and `defaultSql`.',
          },
          {
            kind: 'run-command',
            label: 'Or, if the migration is not applied, delete its package and plan it again',
            command: '{bin} migration plan',
          },
          {
            kind: 'open-url',
            label: 'The upgrade entry `migration-ts-column-defaults` shows the new shape',
            url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
          },
        ],
        meta: {
          operation: 'setDefault',
          option: 'defaultSql',
          upgradeEntry: 'migration-ts-column-defaults',
        },
      }),
    );
  });

  it('setDefault refuses a column with no default', async () => {
    const m = new ExposedMigration(fakeControlStack());

    await expect(
      m.callSetDefault({ schema: 'public', table: 'Box', column: col('changed', 'int4') }),
    ).rejects.toMatchObject({
      code: 'CONTRACT.DEFAULT_INVALID',
      meta: { table: 'Box', column: 'changed', reason: 'set-default-without-default' },
    });
  });

  it('createSchema lowers to an additive create-schema operation', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callCreateSchema({ schema: 'reporting' });

    expect(op.id).toBe('schema.reporting');
    expect(op.operationClass).toBe('additive');
    expect(op.execute[0]?.description).toBe('Create schema "reporting"');
    expect(typeof op.execute[0]?.sql).toBe('string');
  });

  it('setTableSchema, renameSchema and dropSchema give the operations their calls give', async () => {
    const fresh = () => new ExposedMigration(fakeControlStack());

    expect(
      await fresh().callSetTableSchema({ schema: 'billing', table: 'invoice', to: 'finance' }),
    ).toEqual(
      await new SetTableSchemaCall('billing', 'invoice', 'finance').toOp(countingLowerer()),
    );
    expect(await fresh().callSetTableSchema({ table: 'invoice', to: 'billing' })).toEqual(
      await new SetTableSchemaCall(UNBOUND_NAMESPACE_ID, 'invoice', 'billing').toOp(
        countingLowerer(),
      ),
    );
    expect(await fresh().callRenameSchema({ schema: 'billing', to: 'finance' })).toEqual(
      await new RenameSchemaCall('billing', 'finance').toOp(countingLowerer()),
    );
    expect(await fresh().callDropSchema({ schema: 'billing' })).toEqual(
      await new DropSchemaCall('billing').toOp(countingLowerer()),
    );
  });

  it('replaceStoredValue gives the operation its call gives, with no control stack', async () => {
    expect(
      await new ExposedMigration().callReplaceStoredValue({
        schema: 'app',
        table: 'task',
        column: 'labels',
        from: 'a',
        to: 'b',
        many: true,
      }),
    ).toEqual(await new ReplaceStoredValueCall('app', 'task', 'labels', 'a', 'b', true).toOp());
  });

  it('removeStoredValue gives the operation its call gives, with no control stack', async () => {
    expect(
      await new ExposedMigration().callRemoveStoredValue({
        table: 'task',
        column: 'rank',
        value: 3,
      }),
    ).toEqual(
      await new RemoveStoredValueCall(UNBOUND_NAMESPACE_ID, 'task', 'rank', 3, false).toOp(),
    );
  });

  it('dropTable lowers to a destructive drop-table operation', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callDropTable({ schema: 'public', table: 'widget' });

    expect(op.operationClass).toBe('destructive');
    expect(op.execute[0]?.description).toBe('drop table "widget"');
    expect(typeof op.execute[0]?.sql).toBe('string');
  });

  it('alterColumnType takes plain options, and is destructive unless the migration says otherwise', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const where = { schema: 'public', table: 'widget', column: 'count', type: 'int8' };
    const lossy = await m.callAlterColumnType(where);
    const widening = await m.callAlterColumnType({ ...where, operationClass: 'widening' });
    const converted = await m.callAlterColumnType({ ...where, using: '"count"::int8' });

    expect([lossy.operationClass, widening.operationClass, converted.operationClass]).toEqual([
      'destructive',
      'widening',
      'data',
    ]);
    const recorded = await new ExposedMigration(astRecordingControlStack()).callAlterColumnType({
      ...where,
      using: '"count"::int8',
    });
    expect(recorded.execute[0]?.sql).toBe(
      JSON.stringify(
        alterTable({
          schema: 'public',
          table: 'widget',
          actions: [
            alterColumnTypeAction({ columnName: 'count', type: 'int8', using: '"count"::int8' }),
          ],
        }),
      ),
    );
    expect(converted.postcheck[0]?.description).toBe('verify column "count" has type "bigint"');
  });

  it('alterColumnType names an enum in its postcheck by its quoted name, quoted once', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const where = { schema: 'public', table: 'widget', column: 'state' };
    const [single, list] = await Promise.all([
      m.callAlterColumnType({ ...where, type: '"app"."status"' }),
      m.callAlterColumnType({ ...where, type: '"Mood"[]' }),
    ]);
    expect([single.postcheck[0]?.description, list.postcheck[0]?.description]).toEqual([
      'verify column "state" has type "app"."status"',
      'verify column "state" has type "Mood"[]',
    ]);
  });

  it('alterColumnType refuses the options an earlier version wrote, naming the new shape', () => {
    const m = new ExposedMigration(fakeControlStack());
    const earlier = {
      schema: 'public',
      table: 'User',
      column: 'age',
      options: {
        qualifiedTargetType: 'int4',
        formatTypeExpected: 'integer',
        rawTargetTypeForLabel: 'int4',
        using: 'trim("age")::integer',
      },
    } as unknown as Parameters<ExposedMigration['callAlterColumnType']>[0];

    expect(() => m.callAlterColumnType(earlier)).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.OPERATION_OPTION_REMOVED',
        message:
          '`alterColumnType` in migration.ts passes `options`, which this version no longer reads, for column "age" of table "User"',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Pass `{ schema, table, column, type, using? }`: move `options.qualifiedTargetType` to `type` and `options.using` to `using`, and drop the other options.',
          },
          {
            kind: 'run-command',
            label: 'Or, if the migration is not applied, delete its package and plan it again',
            command: '{bin} migration plan',
          },
          {
            kind: 'open-url',
            label:
              'The upgrade entry `postgres-alter-column-type-plain-options` shows the new shape',
            url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
          },
        ],
      }),
    );
  });

  it('alterColumnType refuses a call with no type, naming the shape it takes', () => {
    const m = new ExposedMigration(fakeControlStack());
    const typeless = { schema: 'public', table: 'User', column: 'age' } as unknown as Parameters<
      ExposedMigration['callAlterColumnType']
    >[0];

    expect(() => m.callAlterColumnType(typeless)).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.COLUMN_TYPE_UNREADABLE',
        message:
          'alterColumnType({ schema: "public", table: "User", column: "age" }): it has no `type`',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Pass `{ schema, table, column, type, using? }`, with `type` written as a migration writes it, such as int4 or varchar(20).',
          },
        ],
      }),
    );
  });

  it('alterColumnType checks a type the call marks raw as written', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callAlterColumnType({
      schema: 'public',
      table: 'widget',
      column: 'count',
      type: 'circle',
      raw: true,
    });
    expect(op.postcheck[0]?.description).toBe('verify column "count" has type "circle"');
  });

  it('alterColumnType refuses a type the stack cannot read, naming the call', () => {
    const m = new ExposedMigration(fakeControlStack());
    expect(() =>
      m.callAlterColumnType({ schema: 'public', table: 'widget', column: 'count', type: 'int9' }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.COLUMN_TYPE_UNREADABLE',
        meta: {
          type: 'int9',
          where: 'alterColumnType({ schema: "public", table: "widget", column: "count" })',
        },
      }),
    );
  });

  it('setNotNull lowers to a widening operation', async () => {
    const m = new ExposedMigration(fakeControlStack());
    const op = await m.callSetNotNull({ schema: 'public', table: 'widget', column: 'name' });

    expect(op.operationClass).toBe('widening');
  });
});

function astRecordingControlStack(): ControlStack<'sql', 'postgres'> {
  const lowerer: ExecuteRequestLowerer = {
    lower: () => ({ sql: 'UNUSED', params: [] }),
    renderColumnDefault: async (column) => JSON.stringify(column.default),
    lowerToExecuteRequest: async (ast) => ({ sql: JSON.stringify(ast), params: [] }),
  };
  const adapter = lowerer as unknown as SqlControlAdapter<'postgres'>;
  return {
    target: { id: 'postgres' },
    adapter: { id: 'postgres-test', create: () => adapter, dataTypes: postgresDataTypes },
    extensions: [],
  } as unknown as ControlStack<'sql', 'postgres'>;
}

describe('PostgresMigration op-builder methods with sql values', () => {
  const sqlCases: ReadonlyArray<{
    readonly name: string;
    readonly run: (m: ExposedMigration, text: (body: string) => SqlTextInput) => Promise<Op>;
  }> = [
    {
      name: 'createIndex expression',
      run: (m, text) =>
        m.callCreateExpressionIndex({
          schema: 'public',
          table: 'widget',
          index: 'widget_lower_name_idx',
          expression: text('lower("name")'),
        }),
    },
    {
      name: 'createIndex extras.where',
      run: (m, text) =>
        m.callCreateIndex({
          schema: 'public',
          table: 'widget',
          index: 'widget_name_idx',
          columns: ['name'],
          extras: { unique: true, where: text(`"status" = 'active'`) },
        }),
    },
    {
      name: 'addCheckConstraint',
      run: (m, text) =>
        m.callAddCheckConstraint({
          schema: 'public',
          table: 'widget',
          constraint: 'widget_status_check',
          expression: text(`"status" IN ('active',\n  'inactive')`),
        }),
    },
    {
      name: 'createRlsPolicy using and withCheck',
      run: (m, text) =>
        m.callCreateRlsPolicy({
          schema: 'public',
          table: 'widget',
          policy: {
            naming: { kind: 'wire', prefix: 'widget_owner', hash: '0a1b2c3d' },
            tableName: 'widget',
            namespaceId: 'public',
            operation: 'all',
            roles: ['authenticated'],
            using: text('"userId" = auth.uid()'),
            withCheck: text('"userId" = auth.uid() AND NOT "locked"'),
            permissive: true,
          },
        }),
    },
    {
      name: 'alterColumnType using',
      run: (m, text) =>
        m.callAlterColumnType({
          schema: 'public',
          table: 'widget',
          column: 'count',
          type: 'int8',
          using: text('"count"::int8'),
        }),
    },
    {
      name: 'addColumnWithTemporaryDefault temporaryDefault',
      run: (m, text) =>
        m.callAddColumnWithTemporaryDefault({
          schema: 'public',
          table: 'widget',
          column: 'title',
          type: 'text',
          temporaryDefault: text("''"),
        }),
    },
    {
      name: 'fn and checkExpression',
      run: (m, text) =>
        m.callCreateTable({
          schema: 'public',
          table: 'widget',
          columns: [col('created_at', 'timestamptz', { default: fn(text('now()')) })],
          constraints: [checkExpression('widget_count_check', text('"count" >= 0'))],
        }),
    },
  ];

  it.each(sqlCases)('$name gives the same op for a string and a sql value', async ({ run }) => {
    const m = new ExposedMigration(astRecordingControlStack());
    const fromString = await run(m, (body) => body);
    const fromSql = await run(m, (body) => new SqlExpression(body));

    expect(fromSql).toEqual(fromString);
  });

  it('names the argument when a value is neither a string nor a sql value', () => {
    const m = new ExposedMigration(astRecordingControlStack());
    const notSql = { text: 'x' } as unknown as SqlTextInput;

    expect(() =>
      m.callCreateIndex({
        schema: 'public',
        table: 'widget',
        index: 'widget_name_idx',
        columns: ['name'],
        extras: { where: notSql },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: 'createIndex "widget_name_idx" where must be a string or a sql`...` value.',
        meta: { what: 'createIndex "widget_name_idx" where' },
      }),
    );
  });
});
