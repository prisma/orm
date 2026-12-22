import { describe, expect, it } from 'vitest';
import { planStatements } from '../src/core/migrations/statement-planning';
import {
  ALL_CLASSES,
  contractOf,
  fakeTarget,
  type ModelSpec,
  rejection,
  renameField,
  renameModel,
} from './statement-fixtures';

const ignoringCase = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

const ORDER =
  'A rename onto a name another rename frees, or takes, needs an order or a temporary name that the plan does not work out';

function refusal(
  origin: Record<string, ModelSpec>,
  destination: Record<string, ModelSpec>,
  target: ReturnType<typeof fakeTarget>,
  statements: Parameters<typeof planStatements>[0]['statements'] = [],
) {
  return rejection(
    planStatements({
      policy: ALL_CLASSES,
      statements,
      fromContract: contractOf(origin),
      contract: contractOf(destination),
      target,
    }),
  );
}

const table = (name: string): ModelSpec => ({ table: name, fields: { id: 'id' } });
const usersAndAccounts = fakeTarget(['app.users', 'app.accounts']);
const usersLocation = { namespaceId: 'app', entityKind: 'table', entityName: 'users' };

describe('planStatements refuses a table rename no statement asks for', () => {
  it('when two tables swap names', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('accounts') },
        { User: table('accounts'), Account: table('users') },
        usersAndAccounts,
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": table "accounts" is renamed in the same plan',
      why: `The table of model "app.User" changes from "users" to "accounts", and the table of model "app.Account" changes from "accounts" to "users". ${ORDER}, and without the renames the plan would read the rows of table "accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, give model "app.User" the table "prisma_swap_accounts" and model "app.Account" the table "prisma_swap_users", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give model "app.User" the table "accounts" and model "app.Account" the table "users"; then run \`prisma contract emit\`; then plan again.`,
      location: usersLocation,
    });
  });

  it('when one table takes the name another table leaves', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('accounts') },
        { User: table('accounts'), Account: table('members') },
        usersAndAccounts,
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": table "accounts" is renamed in the same plan',
      why: `The table of model "app.User" changes from "users" to "accounts", and the table of model "app.Account" changes from "accounts" to "members". ${ORDER}, and without the renames the plan would read the rows of table "accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, give model "app.User" the table "prisma_swap_accounts" and model "app.Account" the table "prisma_swap_members", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give model "app.User" the table "accounts" and model "app.Account" the table "members"; then run \`prisma contract emit\`; then plan again.`,
      location: usersLocation,
    });
  });

  it('when four tables move round a cycle, giving each of them a name nothing uses', () => {
    expect(
      refusal(
        { A: table('a'), B: table('b'), C: table('c'), D: table('d') },
        { A: table('b'), B: table('c'), C: table('d'), D: table('a') },
        fakeTarget(['app.a', 'app.b', 'app.c', 'app.d']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename table "a" to "b": table "b" is renamed in the same plan',
      why: `The table of model "app.A" changes from "a" to "b", and the table of model "app.B" changes from "b" to "c". ${ORDER}, and without the renames the plan would read the rows of table "b" as rows of model "app.A". Make the change in two plans. First, in the contract source, give model "app.A" the table "prisma_swap_b", model "app.B" the table "prisma_swap_c", model "app.C" the table "prisma_swap_d" and model "app.D" the table "prisma_swap_a", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give model "app.A" the table "b", model "app.B" the table "c", model "app.C" the table "d" and model "app.D" the table "a"; then run \`prisma contract emit\`; then plan again.`,
      location: { ...usersLocation, entityName: 'a' },
    });
  });

  it('when three tables move along a chain, giving each of them a name nothing uses', () => {
    expect(
      refusal(
        { A: table('a'), B: table('b'), D: table('d') },
        { A: table('b'), B: table('c'), D: table('a') },
        fakeTarget(['app.a', 'app.b', 'app.d']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename table "a" to "b": table "b" is renamed in the same plan',
      why: `The table of model "app.A" changes from "a" to "b", and the table of model "app.B" changes from "b" to "c". ${ORDER}, and without the renames the plan would read the rows of table "b" as rows of model "app.A". Make the change in two plans. First, in the contract source, give model "app.A" the table "prisma_swap_b", model "app.B" the table "prisma_swap_c" and model "app.D" the table "prisma_swap_a", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give model "app.A" the table "b", model "app.B" the table "c" and model "app.D" the table "a"; then run \`prisma contract emit\`; then plan again.`,
      location: { ...usersLocation, entityName: 'a' },
    });
  });

  it('when two tables swap names, giving each a different name nothing uses', () => {
    expect(
      refusal(
        { A: table('x'), B: table('x_'), C: table('prisma_swap_x') },
        { A: table('x_'), B: table('x'), C: table('prisma_swap_x') },
        fakeTarget(['app.x', 'app.x_', 'app.prisma_swap_x']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename table "x" to "x_": table "x_" is renamed in the same plan',
      why: `The table of model "app.A" changes from "x" to "x_", and the table of model "app.B" changes from "x_" to "x". ${ORDER}, and without the renames the plan would read the rows of table "x_" as rows of model "app.A". Make the change in two plans. First, in the contract source, give model "app.A" the table "prisma_swap_x_" and model "app.B" the table "prisma_swap_x__", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give model "app.A" the table "x_" and model "app.B" the table "x"; then run \`prisma contract emit\`; then plan again.`,
      location: { ...usersLocation, entityName: 'x' },
    });
  });

  it('when it takes the table of a removed model', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('accounts') },
        { User: table('accounts') },
        usersAndAccounts,
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": the schema being planned from already has a table "accounts"',
      why: 'The table of model "app.User" changes from "users" to "accounts", and the schema being planned from already has table "accounts", the table of model "app.Account". Without the rename the plan would read the rows of table "accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, remove model "app.Account", or keep it and change its table to a name nothing uses, such as "prisma_swap_accounts"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: usersLocation,
    });
  });

  it('when it takes the table of a removed base and its variant, naming both', () => {
    expect(
      refusal(
        {
          User: table('users'),
          Account: table('accounts'),
          Admin: { table: 'accounts', base: 'Account', fields: {} },
        },
        { User: table('accounts') },
        usersAndAccounts,
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": the schema being planned from already has a table "accounts"',
      why: 'The table of model "app.User" changes from "users" to "accounts", and the schema being planned from already has table "accounts", the table of models "app.Account" and "app.Admin". Without the rename the plan would read the rows of table "accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, remove models "app.Account" and "app.Admin", or keep them and change their table to a name nothing uses, such as "prisma_swap_accounts"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: usersLocation,
    });
  });

  it('when it takes a name the schema has in another case where the target ignores case', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('Accounts') },
        { User: table('accounts') },
        fakeTarget(['app.users', 'app.Accounts'], {}, ['widening'], ignoringCase),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": the schema being planned from already has a table "accounts", as "Accounts"',
      why: 'The table of model "app.User" changes from "users" to "accounts", and the schema being planned from already has table "Accounts", the table of model "app.Account". Without the rename the plan would read the rows of table "Accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, remove model "app.Account", or keep it and change its table to a name nothing uses, such as "prisma_swap_Accounts"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: usersLocation,
    });
  });

  it('when it takes the name a model rename statement frees', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('accounts') },
        { User: table('accounts'), Person: table('people') },
        usersAndAccounts,
        [renameModel('Account', 'Person')],
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "accounts": table "accounts" is renamed in the same plan',
      why: `The table of model "app.User" changes from "users" to "accounts", and model "app.Account" is renamed to "app.Person", which renames table "accounts" to "people". ${ORDER}, and without the renames the plan would read the rows of table "accounts" as rows of model "app.User". Make the change in two plans. First, in the contract source, give model "app.User" the table "prisma_swap_accounts" and model "app.Person" the table "prisma_swap_people", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that with the same statements. Second, give model "app.User" the table "accounts" and model "app.Person" the table "people"; then run \`prisma contract emit\`; then plan again without them.`,
      location: usersLocation,
    });
  });

  it('when a model rename statement takes the name it frees', () => {
    expect(
      refusal(
        { User: table('users'), Account: table('accounts') },
        { User: table('app_users'), Person: table('users') },
        usersAndAccounts,
        [renameModel('Account', 'Person')],
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename table "users" to "app_users": another rename in the same plan takes table name "users"',
      why: `The table of model "app.User" changes from "users" to "app_users", and model "app.Account" is renamed to "app.Person", which renames table "accounts" to "users". ${ORDER}. Make the change in two plans. First, in the contract source, give model "app.User" the table "prisma_swap_app_users" and model "app.Person" the table "prisma_swap_users", tables nothing uses; then run \`prisma contract emit\`; then plan and apply that with the same statements. Second, give model "app.User" the table "app_users" and model "app.Person" the table "users"; then run \`prisma contract emit\`; then plan again without them.`,
      location: usersLocation,
    });
  });
});

const columns = (fields: Record<string, string>): ModelSpec => ({ table: 'users', fields });
const usersWith = (names: readonly string[], sameName?: typeof ignoringCase) =>
  fakeTarget(['app.users'], { 'app.users': names }, ['widening'], sameName);
const columnLocation = (column: string) => ({ ...usersLocation, column });

describe('planStatements refuses a column rename no statement asks for', () => {
  it('when two columns swap names', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'y' }) },
        { User: columns({ a: 'y', b: 'x' }) },
        usersWith(['x', 'y']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename column "users"."x" to "y": column "y" is renamed in the same plan',
      why: `The column of field "app.User.a" changes from "x" to "y", and the column of field "app.User.b" changes from "y" to "x". ${ORDER}, and without the renames the plan would read the values of column "y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_y" and field "app.User.b" the column "prisma_swap_x", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give field "app.User.a" the column "y" and field "app.User.b" the column "x"; then run \`prisma contract emit\`; then plan again.`,
      location: columnLocation('x'),
    });
  });

  it('when one column takes the name another column leaves', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'y' }) },
        { User: columns({ a: 'y', b: 'z' }) },
        usersWith(['x', 'y']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename column "users"."x" to "y": column "y" is renamed in the same plan',
      why: `The column of field "app.User.a" changes from "x" to "y", and the column of field "app.User.b" changes from "y" to "z". ${ORDER}, and without the renames the plan would read the values of column "y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_y" and field "app.User.b" the column "prisma_swap_z", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give field "app.User.a" the column "y" and field "app.User.b" the column "z"; then run \`prisma contract emit\`; then plan again.`,
      location: columnLocation('x'),
    });
  });

  it('when three columns move round a cycle, giving each of them a name nothing uses', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'y', c: 'z' }) },
        { User: columns({ a: 'y', b: 'z', c: 'x' }) },
        usersWith(['x', 'y', 'z']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename column "users"."x" to "y": column "y" is renamed in the same plan',
      why: `The column of field "app.User.a" changes from "x" to "y", and the column of field "app.User.b" changes from "y" to "z". ${ORDER}, and without the renames the plan would read the values of column "y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_y", field "app.User.b" the column "prisma_swap_z" and field "app.User.c" the column "prisma_swap_x", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give field "app.User.a" the column "y", field "app.User.b" the column "z" and field "app.User.c" the column "x"; then run \`prisma contract emit\`; then plan again.`,
      location: columnLocation('x'),
    });
  });

  it('when two columns swap names, giving each a different name nothing uses', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'x_', c: 'prisma_swap_x' }) },
        { User: columns({ a: 'x_', b: 'x', c: 'prisma_swap_x' }) },
        usersWith(['x', 'x_', 'prisma_swap_x']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename column "users"."x" to "x_": column "x_" is renamed in the same plan',
      why: `The column of field "app.User.a" changes from "x" to "x_", and the column of field "app.User.b" changes from "x_" to "x". ${ORDER}, and without the renames the plan would read the values of column "x_" as values of field "app.User.a". Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_x_" and field "app.User.b" the column "prisma_swap_x__", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that. Second, give field "app.User.a" the column "x_" and field "app.User.b" the column "x"; then run \`prisma contract emit\`; then plan again.`,
      location: columnLocation('x'),
    });
  });

  it('when it takes the column of a removed field', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', old: 'y' }) },
        { User: columns({ a: 'y' }) },
        usersWith(['x', 'y']),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename column "users"."x" to "y": the schema being planned from already has a column "y" on table "users"',
      why: 'The column of field "app.User.a" changes from "x" to "y", and the schema being planned from already has column "y" on table "users", the column of field "app.User.old". Without the rename the plan would read the values of column "y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, remove field "app.User.old", or keep it and change its column to a name nothing uses, such as "prisma_swap_y"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: columnLocation('x'),
    });
  });

  it('when it takes a name the table has in another case where the target ignores case', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', old: 'Y' }) },
        { User: columns({ a: 'y' }) },
        usersWith(['x', 'Y'], ignoringCase),
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename column "users"."x" to "y": the schema being planned from already has a column "y" on table "users", as "Y"',
      why: 'The column of field "app.User.a" changes from "x" to "y", and the schema being planned from already has column "Y" on table "users", the column of field "app.User.old". Without the rename the plan would read the values of column "Y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, remove field "app.User.old", or keep it and change its column to a name nothing uses, such as "prisma_swap_Y"; then run `prisma contract emit`; then plan and apply that. Second, make this change; then run `prisma contract emit`; then plan again.',
      location: columnLocation('x'),
    });
  });

  it('when it takes the name a field rename statement frees', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'y' }) },
        { User: columns({ a: 'y', c: 'z' }) },
        usersWith(['x', 'y']),
        [renameField('User', 'b', 'c')],
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary: 'Cannot rename column "users"."x" to "y": column "y" is renamed in the same plan',
      why: `The column of field "app.User.a" changes from "x" to "y", and field "app.User.b" is renamed to "app.User.c", which renames column "y" to "z". ${ORDER}, and without the renames the plan would read the values of column "y" as values of field "app.User.a". Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_y" and field "app.User.c" the column "prisma_swap_z", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that with the same statements. Second, give field "app.User.a" the column "y" and field "app.User.c" the column "z"; then run \`prisma contract emit\`; then plan again without them.`,
      location: columnLocation('x'),
    });
  });

  it('when a field rename statement takes the name it frees', () => {
    expect(
      refusal(
        { User: columns({ a: 'x', b: 'w' }) },
        { User: columns({ a: 'y', c: 'x' }) },
        usersWith(['x', 'w']),
        [renameField('User', 'b', 'c')],
      ),
    ).toEqual({
      kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
      summary:
        'Cannot rename column "users"."x" to "y": another rename in the same plan takes column name "x"',
      why: `The column of field "app.User.a" changes from "x" to "y", and field "app.User.b" is renamed to "app.User.c", which renames column "w" to "x". ${ORDER}. Make the change in two plans. First, in the contract source, give field "app.User.a" the column "prisma_swap_y" and field "app.User.c" the column "prisma_swap_x", columns nothing uses; then run \`prisma contract emit\`; then plan and apply that with the same statements. Second, give field "app.User.a" the column "y" and field "app.User.c" the column "x"; then run \`prisma contract emit\`; then plan again without them.`,
      location: columnLocation('x'),
    });
  });
});
