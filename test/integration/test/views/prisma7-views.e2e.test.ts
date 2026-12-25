/** Follows a project with views in its Prisma 7 schema through the CLI: the schema of https://github.com/prisma/orm/issues/31367, the edits that `db verify` asks for, and the way from Prisma 7 beside Prisma 8 to Prisma 8 alone. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { execute, failureText, fillView, stateOf, viewProject } from './view-project';

const fixture = (path: string) =>
  readFileSync(
    fileURLToPath(new URL(`../fixtures/prisma7-source/${path}`, import.meta.url)),
    'utf-8',
  );

/** Makes each edit of view `Totals` that a refusal names for a Prisma 7 schema. */
function withNamedEdits(schema: string, refusal: string): string {
  const [models = '', view = ''] = schema.split('view Totals');
  const type = String.raw`\w+(?: @db\.\w+(?:\([\d, ]+\))?)?`;
  const edits = refusal.matchAll(
    new RegExp(
      String.raw`Totals\/column:(\w+)(?:(?!Totals\/column:).)*? the view returns, (?:(?:(?!, which).)*? or (${type}) in a Prisma 7 schema|(${type})),`,
      'g',
    ),
  );
  const edited = [...edits].reduce((text, [, field = '', ofPrisma7, ofBoth = '']) => {
    const [scalar = '', nativeType] = (ofPrisma7 ?? ofBoth).split(/ (?=@)/);
    return text.replace(
      new RegExp(`^( *${field} +)\\w+(.*)$`, 'm'),
      (_line, name: string, rest: string) =>
        `${name}${scalar}${rest}${nativeType === undefined ? '' : ` ${nativeType}`}`,
    );
  }, view);
  return `${models}view Totals${edited}`;
}

const linesOf = (schema: string) =>
  schema.split('\n').map((line) => line.trim().replace(/ +/g, ' '));

/** Leaves the Prisma 7 schema: prints the contract as a Prisma 8 schema, which the project reads from now on. */
async function printedSchema(project: ReturnType<typeof viewProject>): Promise<string> {
  await project.succeed('contract', 'print', '--output', 'contract.prisma');
  project.useSchema('printed');
  return readFileSync(join(project.testDir, 'contract.prisma'), 'utf-8');
}

const customerSchema = (viewFields: string) => `generator client {
  provider        = "prisma-client"
  output          = "../generated/prisma"
  previewFeatures = ["views"]
}

datasource db {
  provider = "postgresql"
}

model Customer {
  id     Int             @id
  name   String
  totals CustomerTotals?
  orders Order[]
}

model Order {
  id         Int      @id
  customerId Int
  price      Decimal
  customer   Customer @relation(fields: [customerId], references: [id])
}

view CustomerTotals {
  customerId Int       @unique
  ${viewFields}
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
}
`;

const customerTables = [
  `CREATE TABLE "Customer" ("id" INTEGER NOT NULL, "name" TEXT NOT NULL,
     CONSTRAINT "Customer_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE "Order" ("id" INTEGER NOT NULL, "customerId" INTEGER NOT NULL,
     "price" DECIMAL(65,30) NOT NULL, CONSTRAINT "Order_pkey" PRIMARY KEY ("id"))`,
  `ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId")
     REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
];

const ORDERS = 'count(*) AS "orders"';
const ORDERS_AND_SPENT = `${ORDERS}, sum("price") AS "spent"`;
const createTotals = (columns: string, where = '') =>
  `CREATE OR REPLACE VIEW "customer_totals" AS
     SELECT "customerId", ${columns} FROM "Order"${where} GROUP BY "customerId"`;

withTempDir(({ createTempDir }) => {
  it(
    'the views of a Prisma 7 schema are signed on the database that Prisma 7 and its user built',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        await execute(connectionString, fixture('views/migration.sql'));
        const project = viewProject(createTempDir, connectionString, 'prisma7');
        await project.emitSource(fixture('views/schema.prisma'));
        await project.succeed('db', 'sign');
        for (const strict of [[], ['--strict']]) {
          const verified = await project.succeed('db', 'verify', '--json', ...strict);
          expect(verified.envelope).toMatchObject({ ok: true, diagnostics: [] });
        }
      }),
    timeouts.spinUpPpgDev,
  );

  it(
    'each type that does not match is named with an edit for the Prisma 7 schema, and the edits settle it',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        await execute(connectionString, fixture('view-types/migration.sql'));
        const project = viewProject(createTempDir, connectionString, 'prisma7');
        const schema = fixture('view-types/schema.prisma');
        await project.emitSource(schema);

        const edited = withNamedEdits(schema, failureText(await project.run('db', 'sign')));
        expect(linesOf(edited)).toEqual(linesOf(fixture('view-types/corrected.prisma')));

        await project.emitSource(edited);
        await project.succeed('db', 'sign');
        await project.succeed('db', 'verify');
      }),
    timeouts.spinUpPpgDev,
  );

  it(
    'contract print of a Prisma 7 schema with views gives a Prisma 8 schema with the same storage',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        const project = viewProject(createTempDir, connectionString, 'prisma7');
        await project.emitSource(fixture('views/schema.prisma'));
        const storage = () =>
          JSON.parse(readFileSync(join(project.testDir, 'src/prisma/contract.json'), 'utf-8'))
            .storage;
        const fromPrisma7 = storage();

        await project.emitSource(await printedSchema(project));

        expect(storage()).toEqual(fromPrisma7);
      }),
    timeouts.spinUpPpgDev,
  );

  it(
    'a project goes from Prisma 7 beside Prisma 8 to Prisma 8 alone, and builds an empty database',
    () =>
      withDevDatabase(async ({ connectionString }) => {
        const project = viewProject(createTempDir, connectionString, 'prisma7');

        await execute(connectionString, ...customerTables, createTotals(ORDERS));
        await project.emitSource(customerSchema('orders BigInt'));
        await project.succeed('db', 'sign');

        await execute(connectionString, createTotals(ORDERS_AND_SPENT));
        await project.emitSource(customerSchema('orders BigInt\n  spent Decimal?'));
        await project.succeed('db', 'sign');
        await project.succeed('db', 'verify');

        const printed = await printedSchema(project);
        await project.emitSource(printed);
        await project.succeed('db', 'verify');

        const changedTable = printed.replace(/^( *name +)(String|Text)\b/m, '$1$2?');
        expect(changedTable).not.toBe(printed);
        await project.emitSource(changedTable);
        const first = await project.plan('optional_name');
        if (first.baselineTs === undefined) throw new Error('No baseline was written.');
        await project.editMigration(
          first.baselineTs,
          fillView('customer_totals', createTotals(ORDERS_AND_SPENT)),
        );
        await project.succeed('db', 'migrate');
        await project.succeed('db', 'verify');

        const sqlOnly = await project.newMigration('skip_refunds', first.directory);
        await project.editMigration(sqlOnly, (source) =>
          source
            .replace(
              /^export default/m,
              `import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
const db = postgres({ contract: contractFromJson<End>(endContract) });
$&`,
            )
            .replace(
              /return \[[^\]]*\]/,
              `return [
      this.dataTransform(this.endContract, 'skip-refunds', {
        invariantId: 'skip-refunds',
        run: () => db.raw.sql\`${createTotals(ORDERS_AND_SPENT, ' WHERE "price" > 0')}\`.affectedCount().build(),
      }),
    ]`,
            ),
        );
        await project.succeed('migration', 'ref', 'set', 'production', first.directory);
        await project.succeed('migration', 'ref', 'invariant', 'add', 'production', 'skip-refunds');
        await project.succeed('db', 'migrate', '--to', 'production');

        await withDevDatabase(async ({ connectionString: empty }) => {
          await project.succeed('db', 'migrate', '--to', 'production', '--db', empty);
          await project.succeed('db', 'verify', '--db', empty);
          for (const database of [connectionString, empty]) {
            expect(await stateOf(database)).toEqual({
              relations: { Customer: 'r', Order: 'r', customer_totals: 'v' },
              signed: true,
            });
            const { rows } = await withClient(database, (client) =>
              client.query(`SELECT pg_get_viewdef('customer_totals'::regclass) AS sql`),
            );
            expect(rows[0].sql).toContain('WHERE');
          }
        });
      }),
    timeouts.spinUpPpgDev * 2,
  );
});
