/**
 * Stored-name changes the plan refuses, and the advice followed to the end (Postgres).
 *
 * The Postgres twin of `stored-name-refusals.sqlite.e2e.test.ts`. A model or field that keeps its name while its table or column changes is planned as a rename, unless the rename's new name is taken: by another model's or field's old name (a swap), by a rename statement (a chain, in either direction), or by a model or field the change removes (a takeover). Each journey runs once through `migration plan` and `db migrate`, and once through `db update`.
 *
 * Each refusal is asserted whole: no statement is named in it. Its advice is then followed as printed, in two plans, and the rows are read back under the right names. A takeover offers two routes, removing the model in the first plan or moving its table to a name nothing uses, and both are followed.
 *
 * The swapped models and fields differ in shape, so that the destination's storage differs from the origin's.
 */

import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { timeouts, useDevDatabase } from '../utils/journey-test-helpers';
import { COMMANDS, postgresJourney } from '../utils/stored-name-journeys';
import {
  ACCOUNT_ROW,
  expectAdviceKeepsRows,
  fields,
  MODELS_SEED,
  models,
  type RefusalScenario,
  USER_ROW,
} from '../utils/stored-name-refusal-scenarios';

const SCENARIOS: readonly RefusalScenario[] = [
  {
    name: 'two models swap tables',
    from: models('users', 'accounts'),
    seed: MODELS_SEED,
    to: models('accounts', 'users'),
    args: [],
    conflict: {
      summary:
        'Cannot rename table "accounts" to "users": table "users" is renamed in the same plan',
      why: 'The table of model "public.Account" changes from "accounts" to "users", and the table of model "public.User" changes from "users" to "accounts". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out, and without the renames the plan would read the rows of table "users" as rows of model "public.Account". Make the change in two plans. First, in the contract source, give model "public.Account" the table "prisma_swap_users" and model "public.User" the table "prisma_swap_accounts", tables nothing uses; then run `prisma contract emit`; then plan and apply that. Second, give model "public.Account" the table "users" and model "public.User" the table "accounts"; then run `prisma contract emit`; then plan again.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'accounts' },
    },
    steps: [
      {
        psl: models('prisma_swap_accounts', 'prisma_swap_users'),
        args: [],
        operations: [
          { label: 'Rename table "accounts" to "prisma_swap_users"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "accounts_pkey" to "prisma_swap_users_pkey" on "prisma_swap_users"',
            operationClass: 'widening',
          },
          { label: 'Rename table "users" to "prisma_swap_accounts"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "users_pkey" to "prisma_swap_accounts_pkey" on "prisma_swap_accounts"',
            operationClass: 'widening',
          },
        ],
      },
      {
        psl: models('accounts', 'users'),
        args: [],
        operations: [
          { label: 'Rename table "prisma_swap_users" to "users"', operationClass: 'widening' },
          {
            label: 'Rename primary key "prisma_swap_users_pkey" to "users_pkey" on "users"',
            operationClass: 'widening',
          },
          {
            label: 'Rename table "prisma_swap_accounts" to "accounts"',
            operationClass: 'widening',
          },
          {
            label:
              'Rename primary key "prisma_swap_accounts_pkey" to "accounts_pkey" on "accounts"',
            operationClass: 'widening',
          },
        ],
      },
    ],
    tables: { accounts: [USER_ROW], users: [ACCOUNT_ROW] },
  },
  {
    name: 'two fields swap columns',
    from: fields('  a String @map("x")\n  b Int    @map("y")'),
    seed: `INSERT INTO "users" (id, x, y) VALUES (1, 'ax', 7)`,
    to: fields('  a String @map("y")\n  b Int    @map("x")'),
    args: [],
    conflict: {
      summary: 'Cannot rename column "users"."x" to "y": column "y" is renamed in the same plan',
      why: 'The column of field "public.User.a" changes from "x" to "y", and the column of field "public.User.b" changes from "y" to "x". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out, and without the renames the plan would read the values of column "y" as values of field "public.User.a". Make the change in two plans. First, in the contract source, give field "public.User.a" the column "prisma_swap_y" and field "public.User.b" the column "prisma_swap_x", columns nothing uses; then run `prisma contract emit`; then plan and apply that. Second, give field "public.User.a" the column "y" and field "public.User.b" the column "x"; then run `prisma contract emit`; then plan again.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users', column: 'x' },
    },
    steps: [
      {
        psl: fields('  a String @map("prisma_swap_y")\n  b Int    @map("prisma_swap_x")'),
        args: [],
        operations: [
          { label: 'Rename column "users"."x" to "prisma_swap_y"', operationClass: 'widening' },
          { label: 'Rename column "users"."y" to "prisma_swap_x"', operationClass: 'widening' },
        ],
      },
      {
        psl: fields('  a String @map("y")\n  b Int    @map("x")'),
        args: [],
        operations: [
          { label: 'Rename column "users"."prisma_swap_y" to "y"', operationClass: 'widening' },
          { label: 'Rename column "users"."prisma_swap_x" to "x"', operationClass: 'widening' },
        ],
      },
    ],
    tables: { users: [{ id: 1, y: 'ax', x: 7 }] },
  },
  {
    name: 'a rename statement takes the table a changed @@map frees',
    from: models('users', 'accounts'),
    seed: MODELS_SEED,
    to: models('people', undefined, 'users'),
    args: ['--rename', 'Account:Member'],
    conflict: {
      summary:
        'Cannot rename table "users" to "people": another rename in the same plan takes table name "users"',
      why: 'The table of model "public.User" changes from "users" to "people", and model "public.Account" is renamed to "public.Member", which renames table "accounts" to "users". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out. Make the change in two plans. First, in the contract source, give model "public.User" the table "prisma_swap_people" and model "public.Member" the table "prisma_swap_users", tables nothing uses; then run `prisma contract emit`; then plan and apply that with the same statements. Second, give model "public.User" the table "people" and model "public.Member" the table "users"; then run `prisma contract emit`; then plan again without them.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users' },
    },
    steps: [
      {
        psl: models('prisma_swap_people', undefined, 'prisma_swap_users'),
        args: ['--rename', 'Account:Member'],
        operations: [
          { label: 'Rename table "users" to "prisma_swap_people"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "users_pkey" to "prisma_swap_people_pkey" on "prisma_swap_people"',
            operationClass: 'widening',
          },
          { label: 'Rename table "accounts" to "prisma_swap_users"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "accounts_pkey" to "prisma_swap_users_pkey" on "prisma_swap_users"',
            operationClass: 'widening',
          },
        ],
      },
      {
        psl: models('people', undefined, 'users'),
        args: [],
        operations: [
          { label: 'Rename table "prisma_swap_users" to "users"', operationClass: 'widening' },
          {
            label: 'Rename primary key "prisma_swap_users_pkey" to "users_pkey" on "users"',
            operationClass: 'widening',
          },
          { label: 'Rename table "prisma_swap_people" to "people"', operationClass: 'widening' },
          {
            label: 'Rename primary key "prisma_swap_people_pkey" to "people_pkey" on "people"',
            operationClass: 'widening',
          },
        ],
      },
    ],
    tables: { people: [USER_ROW], users: [ACCOUNT_ROW] },
  },
  {
    name: 'a changed @@map takes the table a rename statement frees',
    from: models('users', 'accounts'),
    seed: MODELS_SEED,
    to: models('accounts', undefined, 'members'),
    args: ['--rename', 'Account:Member'],
    conflict: {
      summary:
        'Cannot rename table "users" to "accounts": table "accounts" is renamed in the same plan',
      why: 'The table of model "public.User" changes from "users" to "accounts", and model "public.Account" is renamed to "public.Member", which renames table "accounts" to "members". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out, and without the renames the plan would read the rows of table "accounts" as rows of model "public.User". Make the change in two plans. First, in the contract source, give model "public.User" the table "prisma_swap_accounts" and model "public.Member" the table "prisma_swap_members", tables nothing uses; then run `prisma contract emit`; then plan and apply that with the same statements. Second, give model "public.User" the table "accounts" and model "public.Member" the table "members"; then run `prisma contract emit`; then plan again without them.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users' },
    },
    steps: [
      {
        psl: models('prisma_swap_accounts', undefined, 'prisma_swap_members'),
        args: ['--rename', 'Account:Member'],
        operations: [
          { label: 'Rename table "users" to "prisma_swap_accounts"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "users_pkey" to "prisma_swap_accounts_pkey" on "prisma_swap_accounts"',
            operationClass: 'widening',
          },
          { label: 'Rename table "accounts" to "prisma_swap_members"', operationClass: 'widening' },
          {
            label:
              'Rename primary key "accounts_pkey" to "prisma_swap_members_pkey" on "prisma_swap_members"',
            operationClass: 'widening',
          },
        ],
      },
      {
        psl: models('accounts', undefined, 'members'),
        args: [],
        operations: [
          { label: 'Rename table "prisma_swap_members" to "members"', operationClass: 'widening' },
          {
            label: 'Rename primary key "prisma_swap_members_pkey" to "members_pkey" on "members"',
            operationClass: 'widening',
          },
          {
            label: 'Rename table "prisma_swap_accounts" to "accounts"',
            operationClass: 'widening',
          },
          {
            label:
              'Rename primary key "prisma_swap_accounts_pkey" to "accounts_pkey" on "accounts"',
            operationClass: 'widening',
          },
        ],
      },
    ],
    tables: { accounts: [USER_ROW], members: [ACCOUNT_ROW] },
  },
  {
    name: 'a rename statement takes the column a changed @map frees',
    from: fields('  a String @map("x")\n  b String'),
    seed: `INSERT INTO "users" (id, x, b) VALUES (1, 'ax', 'bb')`,
    to: fields('  a String @map("y")\n  c String @map("x")'),
    args: ['--rename', 'User.b:User.c'],
    conflict: {
      summary:
        'Cannot rename column "users"."x" to "y": another rename in the same plan takes column name "x"',
      why: 'The column of field "public.User.a" changes from "x" to "y", and field "public.User.b" is renamed to "public.User.c", which renames column "b" to "x". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out. Make the change in two plans. First, in the contract source, give field "public.User.a" the column "prisma_swap_y" and field "public.User.c" the column "prisma_swap_x", columns nothing uses; then run `prisma contract emit`; then plan and apply that with the same statements. Second, give field "public.User.a" the column "y" and field "public.User.c" the column "x"; then run `prisma contract emit`; then plan again without them.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users', column: 'x' },
    },
    steps: [
      {
        psl: fields('  a String @map("prisma_swap_y")\n  c String @map("prisma_swap_x")'),
        args: ['--rename', 'User.b:User.c'],
        operations: [
          { label: 'Rename column "users"."b" to "prisma_swap_x"', operationClass: 'widening' },
          { label: 'Rename column "users"."x" to "prisma_swap_y"', operationClass: 'widening' },
        ],
      },
      {
        psl: fields('  a String @map("y")\n  c String @map("x")'),
        args: [],
        operations: [
          { label: 'Rename column "users"."prisma_swap_y" to "y"', operationClass: 'widening' },
          { label: 'Rename column "users"."prisma_swap_x" to "x"', operationClass: 'widening' },
        ],
      },
    ],
    tables: { users: [{ id: 1, y: 'ax', x: 'bb' }] },
  },
  {
    name: 'a changed @map takes the column a rename statement frees',
    from: fields('  a String @map("x")\n  b String'),
    seed: `INSERT INTO "users" (id, x, b) VALUES (1, 'ax', 'bb')`,
    to: fields('  a String @map("b")\n  c String'),
    args: ['--rename', 'User.b:User.c'],
    conflict: {
      summary: 'Cannot rename column "users"."x" to "b": column "b" is renamed in the same plan',
      why: 'The column of field "public.User.a" changes from "x" to "b", and field "public.User.b" is renamed to "public.User.c", which renames column "b" to "c". A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out, and without the renames the plan would read the values of column "b" as values of field "public.User.a". Make the change in two plans. First, in the contract source, give field "public.User.a" the column "prisma_swap_b" and field "public.User.c" the column "prisma_swap_c", columns nothing uses; then run `prisma contract emit`; then plan and apply that with the same statements. Second, give field "public.User.a" the column "b" and field "public.User.c" the column "c"; then run `prisma contract emit`; then plan again without them.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users', column: 'x' },
    },
    steps: [
      {
        psl: fields('  a String @map("prisma_swap_b")\n  c String @map("prisma_swap_c")'),
        args: ['--rename', 'User.b:User.c'],
        operations: [
          { label: 'Rename column "users"."b" to "prisma_swap_c"', operationClass: 'widening' },
          { label: 'Rename column "users"."x" to "prisma_swap_b"', operationClass: 'widening' },
        ],
      },
      {
        psl: fields('  a String @map("b")\n  c String'),
        args: [],
        operations: [
          { label: 'Rename column "users"."prisma_swap_b" to "b"', operationClass: 'widening' },
          { label: 'Rename column "users"."prisma_swap_c" to "c"', operationClass: 'widening' },
        ],
      },
    ],
    tables: { users: [{ id: 1, b: 'ax', c: 'bb' }] },
  },
  {
    name: 'a changed @@map takes the table of a removed model',
    from: models('users', 'accounts'),
    seed: MODELS_SEED,
    to: models('accounts', undefined),
    args: [],
    conflict: {
      summary:
        'Cannot rename table "users" to "accounts": the schema being planned from already has a table "accounts"',
      why: 'The table of model "public.User" changes from "users" to "accounts", and the schema being planned from already has table "accounts", the table of model "public.Account". Without the rename the plan would read the rows of table "accounts" as rows of model "public.User". Make the change in two plans. First, in the contract source, remove model "public.Account", or keep it and change its table to a name nothing uses, such as "prisma_swap_accounts"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users' },
    },
    steps: [
      {
        psl: models('users', 'prisma_swap_accounts'),
        args: [],
        operations: [
          {
            label: 'Rename table "accounts" to "prisma_swap_accounts"',
            operationClass: 'widening',
          },
          {
            label:
              'Rename primary key "accounts_pkey" to "prisma_swap_accounts_pkey" on "prisma_swap_accounts"',
            operationClass: 'widening',
          },
        ],
      },
      {
        psl: models('accounts', undefined),
        args: ['--delete', 'Account'],
        operations: [
          { label: 'Rename table "users" to "accounts"', operationClass: 'widening' },
          {
            label: 'Rename primary key "users_pkey" to "accounts_pkey" on "accounts"',
            operationClass: 'widening',
          },
          { label: 'Drop table "prisma_swap_accounts"', operationClass: 'destructive' },
        ],
      },
    ],
    tables: { accounts: [USER_ROW] },
  },
  {
    name: 'a changed @@map takes the table of a removed model, and the model is removed first',
    from: models('users', 'accounts'),
    seed: MODELS_SEED,
    to: models('accounts', undefined),
    args: [],
    conflict: {
      summary:
        'Cannot rename table "users" to "accounts": the schema being planned from already has a table "accounts"',
      why: 'The table of model "public.User" changes from "users" to "accounts", and the schema being planned from already has table "accounts", the table of model "public.Account". Without the rename the plan would read the rows of table "accounts" as rows of model "public.User". Make the change in two plans. First, in the contract source, remove model "public.Account", or keep it and change its table to a name nothing uses, such as "prisma_swap_accounts"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users' },
    },
    steps: [
      {
        psl: models('users', undefined),
        args: ['--delete', 'Account'],
        operations: [{ label: 'Drop table "accounts"', operationClass: 'destructive' }],
      },
      {
        psl: models('accounts', undefined),
        args: [],
        operations: [
          { label: 'Rename table "users" to "accounts"', operationClass: 'widening' },
          {
            label: 'Rename primary key "users_pkey" to "accounts_pkey" on "accounts"',
            operationClass: 'widening',
          },
        ],
      },
    ],
    tables: { accounts: [USER_ROW] },
  },
  {
    name: 'a changed @map takes the column of a removed field',
    from: fields('  a String @map("x")\n  b String @map("y")'),
    seed: `INSERT INTO "users" (id, x, y) VALUES (1, 'ax', 'by')`,
    to: fields('  a String @map("y")'),
    args: [],
    conflict: {
      summary:
        'Cannot rename column "users"."x" to "y": the schema being planned from already has a column "y" on table "users"',
      why: 'The column of field "public.User.a" changes from "x" to "y", and the schema being planned from already has column "y" on table "users", the column of field "public.User.b". Without the rename the plan would read the values of column "y" as values of field "public.User.a". Make the change in two plans. First, in the contract source, remove field "public.User.b", or keep it and change its column to a name nothing uses, such as "prisma_swap_y"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: { namespaceId: 'public', entityKind: 'table', entityName: 'users', column: 'x' },
    },
    steps: [
      {
        psl: fields('  a String @map("x")\n  b String @map("prisma_swap_y")'),
        args: [],
        operations: [
          { label: 'Rename column "users"."y" to "prisma_swap_y"', operationClass: 'widening' },
        ],
      },
      {
        psl: fields('  a String @map("y")'),
        args: ['--delete', 'User.b'],
        operations: [
          { label: 'Rename column "users"."x" to "y"', operationClass: 'widening' },
          { label: 'Drop column "prisma_swap_y" from "users"', operationClass: 'destructive' },
        ],
      },
    ],
    tables: { users: [{ id: 1, y: 'ax' }] },
  },
];

withTempDir(({ createTempDir }) => {
  describe.each(
    SCENARIOS.flatMap((scenario) => COMMANDS.map((command) => ({ scenario, command }))),
  )('Journey (Postgres): $scenario.name, with $command', ({ scenario, command }) => {
    const db = useDevDatabase();

    it(
      'is refused with no statement named, and the advice, followed, keeps every row under the right name',
      async () => {
        const journey = postgresJourney(db.connectionString, createTempDir, command);
        await expectAdviceKeepsRows(journey, scenario);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
