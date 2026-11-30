import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { describe, expect, it } from 'vitest';
import { DeleteEveryRowCall, DeleteRowsCall } from '../../src/core/migrations/op-factory-call';
import { postgresTypeLookups } from '../postgres-type-lookups';

describe('deleteRows', () => {
  it('deletes the rows that hold the value, and checks afterwards that none does', async () => {
    expect(await new DeleteRowsCall('app', 'issue', 'kind', 'Bug').toOp()).toEqual({
      id: 'deleteRows.issue.kind.Bug',
      label: 'Delete the rows of "issue" that hold value "Bug" in column "kind"',
      operationClass: 'destructive',
      target: {
        id: 'postgres',
        details: { schema: 'app', objectType: 'column', name: 'kind', table: 'issue' },
      },
      precheck: [],
      execute: [
        {
          description: 'delete the rows of "issue" that hold value "Bug" in column "kind"',
          sql: 'DELETE FROM "app"."issue" WHERE "kind" = $1',
          params: ['Bug'],
        },
      ],
      postcheck: [
        {
          description: 'verify no row of "issue" holds value "Bug" in column "kind"',
          sql: 'SELECT NOT EXISTS (SELECT 1 FROM "app"."issue" WHERE "kind" = $1) AS result',
          params: ['Bug'],
        },
      ],
    });
  });

  it('writes the value through the codec it carries, and renders the codec', async () => {
    const codec = { codecRef: { codecId: 'pg/int8@1' }, codecs: postgresTypeLookups.codecLookup };
    const call = new DeleteRowsCall(UNBOUND_NAMESPACE_ID, 'issue', 'rank', '7', codec);

    expect([
      (await call.toOp()).execute[0]?.params,
      call.renderTypeScript(),
      call.importRequirements(),
    ]).toEqual([
      ['7'],
      'this.deleteRows({ table: "issue", column: "rank", value: "7", codecRef: { codecId: "pg/int8@1" } })',
      [],
    ]);
  });

  it('refuses a value that is neither a string nor a number', () => {
    expect(() => new DeleteRowsCall('app', 'issue', 'kind', null as unknown as string)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message:
          'deleteRows({ schema: "app", table: "issue", column: "kind" }): value must be a string or a number; got null',
      }),
    );
  });
});

describe('deleteEveryRow', () => {
  it('deletes every row of the table, and checks afterwards that it has none', async () => {
    expect(await new DeleteEveryRowCall('app', 'accounts').toOp()).toEqual({
      id: 'deleteEveryRow.accounts',
      label: 'Delete every row of "accounts"',
      operationClass: 'destructive',
      target: { id: 'postgres', details: { schema: 'app', objectType: 'table', name: 'accounts' } },
      precheck: [
        {
          description:
            'row-level security does not filter the rows of "accounts" for the role that runs this migration. A role it filters would delete only the rows it can see, and the rows it cannot see would then read as rows of the model that now uses the table. Run this migration as a role that row-level security does not filter: a superuser, a role with BYPASSRLS, or the owner of "accounts" when the table does not force row-level security',
          sql: `SELECT NOT COALESCE(pg_catalog.row_security_active(to_regclass('"app"."accounts"')), false) AS result`,
          params: [],
        },
      ],
      execute: [
        {
          description: 'delete every row of "accounts"',
          sql: 'DELETE FROM "app"."accounts"',
          params: [],
        },
      ],
      postcheck: [
        {
          description: 'verify row-level security does not filter the rows of "accounts"',
          sql: `SELECT NOT COALESCE(pg_catalog.row_security_active(to_regclass('"app"."accounts"')), false) AS result`,
          params: [],
        },
        {
          description: 'verify "accounts" has no row',
          sql: 'SELECT NOT EXISTS (SELECT 1 FROM "app"."accounts") AS result',
          params: [],
        },
      ],
    });
  });

  it('renders the call with only the table', () => {
    const call = new DeleteEveryRowCall(UNBOUND_NAMESPACE_ID, 'accounts');
    expect([call.label, call.renderTypeScript(), call.importRequirements()]).toEqual([
      'Delete every row of "accounts"',
      'this.deleteEveryRow({ table: "accounts" })',
      [],
    ]);
  });
});
