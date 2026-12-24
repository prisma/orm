import postgresAdapter from '@internal/adapter-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { type ParamRef, RawQueryAst } from '@internal/sql-relational-core/ast';
import postgresTarget from '@internal/target-postgres/control';
import { dataTransform } from '@internal/target-postgres/data-transform';
import { describe, expect, it } from 'vitest';
import { contractFromJson } from '../src/static/contract-from-json';
import postgresStatic from '../src/static/postgres-static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const controlStack = createControlStack({
  family: sqlFamily,
  target: postgresTarget,
  adapter: postgresAdapter,
});
const db = () => postgresStatic({ contract });

/** Interpolated values ride the node's param refs. A plan lists them once lowered. */
const paramValues = (ast: RawQueryAst): unknown[] =>
  ast.collectParamRefs().map((ref) => (ref as ParamRef).value);

describe('the raw lane on the client', () => {
  it('builds a plan from a template the way a caller writes one', () => {
    const client = db();
    const users = client.sql.public.users;

    const plan = client.raw.sql`SELECT id, email FROM users WHERE invited_by_id = ${1}`
      .returnsRow({ id: users.columns.id, email: users.columns.email })
      .build();

    expect(plan.ast).toBeInstanceOf(RawQueryAst);
    expect(plan.meta.lane).toBe('raw');
    expect(plan.meta.target).toBe('postgres');
    expect(paramValues(plan.ast as RawQueryAst)).toEqual([1]);
  });

  it('carries the declared columns onto the node', () => {
    const plan = db().raw.sql`SELECT count(*) AS n FROM users`
      .returnsRow({ n: 'pg/int8@1' })
      .build();
    const ast = plan.ast as RawQueryAst;

    expect(ast.result).toEqual({
      kind: 'rows',
      columns: { n: { codecId: 'pg/int8@1', nullable: false } },
    });
  });

  it('builds an affected-count plan from the mutation terminator', () => {
    const plan = db().raw.sql`UPDATE users SET name = ${'Ada'} WHERE id = ${1}`
      .affectedCount()
      .build();

    expect((plan.ast as RawQueryAst).result).toEqual({ kind: 'affected-count' });
    expect(paramValues(plan.ast as RawQueryAst)).toEqual(['Ada', 1]);
  });

  it('keeps the backslashes of a data transform as written, in db.raw.sql and fns.raw', async () => {
    const client = db();
    const operation = await dataTransform(
      contract,
      'strip-spaces',
      {
        check: () =>
          client.sql.public.users
            .select('id')
            .where((_f, fns) => fns.raw`email ~ '(\w)\x'`.returns('pg/bool@1'))
            .limit(1),
        run: [
          () =>
            client.sql.public.users.update((_f, fns) => ({
              email: fns.raw`regexp_replace(email, '\s+', '')`.returns('pg/text@1'),
            })),
          () =>
            client.raw
              .sql`UPDATE users SET email = regexp_replace(email, '(\w)\x', '\1')`.affectedCount(),
        ],
      },
      postgresAdapter.create(controlStack),
    );

    expect({
      precheck: operation.precheck.map((step) => step.sql),
      execute: operation.execute.map((step) => step.sql),
    }).toEqual({
      precheck: [
        `SELECT EXISTS (SELECT "id" AS "id" FROM "public"."users" WHERE email ~ '(\\w)\\x' LIMIT 1) AS ok`,
      ],
      execute: [
        `UPDATE "public"."users" SET "email" = regexp_replace(email, '\\s+', '')`,
        "UPDATE users SET email = regexp_replace(email, '(\\w)\\x', '\\1')",
      ],
    });
  });
});
