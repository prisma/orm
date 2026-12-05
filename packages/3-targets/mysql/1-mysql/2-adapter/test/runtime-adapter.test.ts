import type { SqlExecuteRequest, SqlQueryable } from '@internal/sql-relational-core/ast';
import {
  BinaryExpr,
  ColumnRef,
  JoinAst,
  ProjectionItem,
  SelectAst,
  TableSource,
} from '@internal/sql-relational-core/ast';
import { createSqlExecutionStack } from '@internal/sql-runtime';
import { MysqlCreateTable } from '@internal/target-mysql/ddl';
import { mysqlTargetDescriptorMetaRuntime } from '@internal/target-mysql/descriptor-meta-runtime';
import mysqlRuntimeTarget, {
  createMysqlRuntimeTargetDescriptor,
} from '@internal/target-mysql/runtime';
import { describe, expect, it } from 'vitest';
import { mysqlAdapterCapabilities } from '../src/core/capabilities';
import { mysqlAdapterDescriptorMeta } from '../src/core/descriptor-meta';
import { mysqlRawCodecInferer } from '../src/core/raw-codec-inferer';
import mysqlRuntimeAdapter, {
  createMysqlRuntimeAdapterDescriptor,
} from '../src/core/runtime/runtime-adapter';
import { MysqlSqlRenderer } from '../src/core/sql-renderer';

const signatureRow = {
  space: 'app',
  core_hash: 'sha256:core',
  profile_hash: 'sha256:profile',
  invariants: '[]',
  signed_at: '2024-01-02 03:04:05.678',
};

function queryable(tables: readonly string[], signatures: readonly Record<string, unknown>[]) {
  const requests: SqlExecuteRequest[] = [];
  const answer = (request: SqlExecuteRequest): readonly Record<string, unknown>[] =>
    request.sql.includes('information_schema.TABLES')
      ? tables.filter((name) => request.params?.[0] === name).map((name) => ({ TABLE_NAME: name }))
      : signatures;
  const target: SqlQueryable & { readonly requests: SqlExecuteRequest[] } = {
    requests,
    async *query<Row>(request: SqlExecuteRequest): AsyncIterable<Row> {
      requests.push(request);
      for (const row of answer(request)) yield row as Row;
    },
    async execute() {
      return { affectedRows: 0 };
    },
  };
  return target;
}

function createAdapter() {
  return mysqlRuntimeAdapter.create(
    createSqlExecutionStack({
      target: mysqlRuntimeTarget,
      adapter: mysqlRuntimeAdapter,
      extensions: [],
    }),
  );
}

describe('the MySQL runtime adapter', () => {
  it('reports the adapter capabilities and lowers a select with the MySQL renderer', () => {
    const adapter = createAdapter();
    const ast = SelectAst.from(TableSource.named('user')).withProjection([
      ProjectionItem.of('id', ColumnRef.of('user', 'id')),
    ]);
    expect({
      profile: { id: adapter.profile.id, capabilities: adapter.profile.capabilities },
      lowered: adapter.lower(ast, { contract: undefined as never }),
    }).toEqual({
      profile: { id: 'mysql/default@1', capabilities: mysqlAdapterCapabilities },
      lowered: {
        sql: 'SELECT `user`.`id` AS `id` FROM `user`',
        params: [],
      },
    });
  });

  it('builds the adapter of a target that extends MySQL, whose profile id and target and whose errors name it', () => {
    const other = { targetId: 'other', displayName: 'Other' } as const;
    const descriptor = createMysqlRuntimeAdapterDescriptor({
      descriptorMeta: {
        ...mysqlAdapterDescriptorMeta,
        targetId: 'other',
        id: 'other',
        capabilities: [],
      },
      target: other,
      renderer: (codecs, target) => new MysqlSqlRenderer(codecs, target),
    });
    const adapter = descriptor.create(
      createSqlExecutionStack({
        target: createMysqlRuntimeTargetDescriptor({
          descriptorMeta: { ...mysqlTargetDescriptorMetaRuntime, ...other, id: 'other' },
        }),
        adapter: descriptor,
        extensions: [],
      }),
    );
    const fullJoin = SelectAst.from(TableSource.named('user'))
      .withProjection([ProjectionItem.of('id', ColumnRef.of('user', 'id'))])
      .withJoins([
        JoinAst.full(
          TableSource.named('post'),
          BinaryExpr.eq(ColumnRef.of('user', 'id'), ColumnRef.of('post', 'userId')),
        ),
      ]);
    expect({
      targetId: adapter.targetId,
      profile: {
        id: adapter.profile.id,
        target: adapter.profile.target,
        capabilities: adapter.profile.capabilities,
      },
    }).toEqual({
      targetId: 'other',
      profile: { id: 'other/default@1', target: 'other', capabilities: [] },
    });
    expect(() => adapter.lower(fullJoin, { contract: undefined as never })).toThrow(
      expect.objectContaining({
        message: 'Other has no FULL JOIN',
        meta: { target: 'other', feature: 'full-join' },
      }),
    );
  });

  it('refuses to lower DDL, which belongs to the control adapter', () => {
    const ddl = new MysqlCreateTable({ table: 't', columns: [] });
    expect(() => createAdapter().lower(ddl as never, { contract: undefined as never })).toThrow(
      expect.objectContaining({ code: 'RUNTIME.DDL_UNSUPPORTED' }),
    );
  });

  it("reads the application's signature from prisma_signatures, and says a release candidate's tables are behind", async () => {
    const adapter = createAdapter();
    const present = queryable(['prisma_signatures'], [signatureRow]);
    expect({
      noTable: await adapter.profile.readSignature(queryable([], [])),
      releaseCandidate: await adapter.profile.readSignature(queryable(['_prisma_marker'], [])),
      absent: await adapter.profile.readSignature(queryable(['prisma_signatures'], [])),
      present: await adapter.profile.readSignature(present),
      read: present.requests.at(-1),
    }).toEqual({
      noTable: { kind: 'no-table' },
      releaseCandidate: {
        kind: 'earlier-release',
        move: { tablesLeft: ['_prisma_marker'], progress: 'not-started' },
      },
      absent: { kind: 'absent' },
      present: {
        kind: 'present',
        record: {
          storageHash: 'sha256:core',
          profileHash: 'sha256:profile',
          contractJson: null,
          canonicalVersion: null,
          updatedAt: new Date('2024-01-02T03:04:05.678Z'),
          appTag: null,
          meta: {},
          invariants: [],
        },
      },
      read: {
        sql: 'SELECT `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at` FROM `prisma_signatures` WHERE `space` = ?',
        params: ['app'],
      },
    });
  });
});

describe('the MySQL raw codec inferer', () => {
  it.each([
    [1, 'mysql/int@1'],
    [-(2 ** 31), 'mysql/int@1'],
    [10n, 'mysql/bigint@1'],
    ['x', 'mysql/text@1'],
  ] as const)('infers %s as %s', (value, codecId) => {
    expect(mysqlRawCodecInferer.inferCodec(value)).toBe(codecId);
  });

  it.each([[1.5], [2 ** 31], [true], [new Uint8Array([1])]] as const)(
    'refuses %s, which no MySQL codec here takes',
    (value) => {
      expect(() => mysqlRawCodecInferer.inferCodec(value)).toThrow(
        expect.objectContaining({ code: 'RUNTIME.RAW_SQL_UNSUPPORTED_INTERPOLATION' }),
      );
    },
  );
});
