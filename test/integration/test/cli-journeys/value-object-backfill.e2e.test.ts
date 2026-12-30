/**
 * A value object field that becomes required, on Postgres, with rows that hold the value object.
 *
 * `User.address` holds an `Address` and `User.previous` a list of them. Adding `country String` to `Address`:
 *
 * - B1: `migration plan` without a statement is refused, naming `--backfill Address.country`. With it, the plan writes one `fillStoredKey` per column and path whose value is `placeholder("Address.country:value")`, and `ops.json` stays empty. A value the field's data type refuses, such as `12`, fails `node migration.ts` with `CONTRACT.ARGUMENT_INVALID` before `ops.json` is written. Writing a string and running `node migration.ts` writes `ops.json`; `db migrate` fills every object, the new check accepts the rows, and a further plan is empty.
 * - B2: `db update` fills the field with a temporary value, `""`, and prints it with the `--backfill` statement that chooses the value. Adding `seen DateTime` next is refused, since `""` is no date, naming `migration plan --backfill Address.seen`.
 *
 * - B3: when `Address` also loses `zip`, which no statement renames, `migration plan` refuses at once, offering `--rename Address.zip:Address.country` first, then `--backfill Address.country`, and saying that `--delete Address.zip` still needs `--backfill`. With `--rename` it plans the rename and no fill. With `--delete Address.zip --backfill Address.country` the plan writes the placeholder; once it is filled, `node migration.ts` and `db migrate` remove `zip` and fill `country`.
 *
 * Each reads the rows back, shows the shape checks of both columns were replaced over the filled rows, and ends with `db verify --schema-only` clean and a further plan empty.
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  engineError,
  type JourneyContext,
  latestMigrationDirName,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

function userContract(addressMembers: string): string {
  return `// use prisma-8

type Address {
${addressMembers}}

model User {
  id       Int       @id
  address  Address?
  previous Address[]
  @@map("user")
}
`;
}

const ADDRESS = userContract('  street String\n');
const ADDRESS_WITH_COUNTRY = userContract('  street  String\n  country String\n');
const ADDRESS_WITH_ZIP = userContract('  street String\n  zip    String\n');
const ADDRESS_WITH_SEEN = userContract('  street  String\n  country String\n  seen    DateTime\n');

const ZIP_ROWS = `INSERT INTO "user" (id, address, previous) VALUES
  (1, '{"street": "Main St", "zip": "0150"}', '[{"street": "Elm St", "zip": "0151"}]')`;

const ROWS = `INSERT INTO "user" (id, address, previous) VALUES
  (1, '{"street": "Main St"}', '[{"street": "Elm St"}, {"street": "Oak St"}]'),
  (2, NULL, '[]')`;

async function emit(ctx: JourneyContext, psl: string, label: string): Promise<void> {
  writeFileSync(join(ctx.testDir, 'contract.prisma'), psl, 'utf-8');
  const emitted = await runContractEmit(ctx);
  expect(emitted.exitCode, `${label}: emit: ${emitted.stderr}`).toBe(0);
}

async function shapeChecks(connectionString: string): Promise<readonly string[]> {
  const { rows } = await sql(
    connectionString,
    `SELECT conname FROM pg_constraint WHERE conrelid = 'public.user'::regclass AND contype = 'c' ORDER BY conname`,
  );
  return rows.map((row) => String(row['conname']));
}

/** Both shape checks are new, so each was added over the filled rows. */
async function expectNewShapeChecks(
  connectionString: string,
  before: readonly string[],
  label: string,
): Promise<void> {
  const after = await shapeChecks(connectionString);
  expect(after, `${label}: one shape check per column`).toEqual([
    expect.stringMatching(/^user_address_shape_[0-9a-f]{8}$/),
    expect.stringMatching(/^user_previous_shape_[0-9a-f]{8}$/),
  ]);
  expect(
    after.filter((name) => before.includes(name)),
    `${label}: each check is new`,
  ).toEqual([]);
}

async function users(connectionString: string): Promise<unknown[]> {
  return (await sql(connectionString, 'SELECT id, address, previous FROM "user" ORDER BY id')).rows;
}

withTempDir(({ createTempDir }) => {
  describe('B1: migration plan --backfill Address.country', () => {
    const db = useDevDatabase();

    it(
      'is needed, writes a placeholder value, and fills every object once the value is written',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        await emit(ctx, ADDRESS, 'B1.01');
        const initial = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(initial.exitCode, `B1.02: plan: ${initial.stderr}`).toBe(0);
        expect((await runMigrate(ctx)).exitCode, 'B1.02: migrate').toBe(0);
        await sql(db.connectionString, ROWS);
        const before = await shapeChecks(db.connectionString);

        await emit(ctx, ADDRESS_WITH_COUNTRY, 'B1.03');
        const from = ['--name', 'country', '--from', latestMigrationDirName(ctx)];
        const refused = await runMigrationPlan(ctx, [...from, '--json']);
        expect(refused.exitCode, 'B1.04: refused without --backfill').not.toBe(0);
        expect(JSON.stringify(engineError(refused)), 'B1.04: names the statement').toContain(
          'Add --backfill Address.country',
        );

        const planned = await runMigrationPlan(ctx, [
          ...from,
          '--backfill',
          'Address.country',
          '--json',
        ]);
        expect(planned.exitCode, `B1.05: plan --backfill: ${planned.stderr}`).toBe(0);
        expect(parseJsonOutput<{ placeholderPaths?: readonly string[] }>(planned)).toMatchObject({
          placeholderPaths: [expect.any(String)],
        });
        expect(
          parseJsonOutput<{ operations: readonly { label: string }[] }>(planned).operations.map(
            ({ label }) => label,
          ),
          'B1.05: the plan lists the fills',
        ).toEqual(
          expect.arrayContaining([
            'Fill key "country" at path "$" in column "address" of "user"',
            'Fill key "country" at path "$[*]" in column "previous" of "user"',
          ]),
        );
        const dir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
        const written = readFileSync(join(dir, 'migration.ts'), 'utf-8');
        const fills = [
          ...written.matchAll(
            /this\.fillStoredKey\(\{\s*schema: 'public',\s*table: 'user',\s*column: '(\w+)',\s*path: '([^']+)',\s*value: placeholder\('Address\.country:value'\),\s*field: 'Address\.country',\s*\}\)/g,
          ),
        ].map(([, column, path]) => `${column} ${path}`);
        expect(fills, 'B1.05: a placeholder fill per column and path').toEqual([
          'address $.country',
          'previous $[*].country',
        ]);
        expect(JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf-8')), 'B1.05: no ops').toEqual(
          [],
        );

        const unfilled = await runMigrate(ctx, ['--json']);
        expect(unfilled.exitCode, 'B1.05: db migrate refuses unfilled placeholders').not.toBe(0);
        expect(engineError(unfilled), 'B1.05: names the migration and the command').toMatchObject({
          code: 'MIGRATION.UNFILLED_PLACEHOLDER',
          why: expect.stringContaining(`migrations/app/${latestMigrationDirName(ctx)}`),
          nextActions: expect.arrayContaining([
            expect.objectContaining({
              command: expect.stringContaining(
                `node migrations/app/${latestMigrationDirName(ctx)}/migration.ts`,
              ),
            }),
          ]),
        });

        writeFileSync(
          join(dir, 'migration.ts'),
          written.replaceAll("placeholder('Address.country:value')", '12'),
        );
        const refusedValue = await selfEmitMigration(ctx, [
          '--dir',
          dir,
          '--config',
          ctx.configPath,
        ]);
        expect(refusedValue.exitCode, 'B1.06: a number is refused for a String field').not.toBe(0);
        expect(
          `${refusedValue.stdout}${refusedValue.stderr}`.split(
            'value 12 for field "Address.country" is not a String',
          ).length,
          'B1.06: names the field and its type, once',
        ).toBe(2);
        expect(
          JSON.parse(readFileSync(join(dir, 'ops.json'), 'utf-8')),
          'B1.06: still no ops',
        ).toEqual([]);

        const filled = written.replaceAll("placeholder('Address.country:value')", "'NO'");
        expect(filled, 'B1.06: no placeholder left').not.toContain('placeholder(');
        writeFileSync(join(dir, 'migration.ts'), filled);
        const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
        expect(
          emitted.exitCode,
          `B1.06: node migration.ts: ${emitted.stdout}${emitted.stderr}`,
        ).toBe(0);
        const migrate = await runMigrate(ctx, ['--json']);
        expect(migrate.exitCode, `B1.07: migrate: ${JSON.stringify(engineError(migrate))}`).toBe(0);

        expect(await users(db.connectionString), 'B1.07: every object is filled').toEqual([
          {
            id: 1,
            address: { street: 'Main St', country: 'NO' },
            previous: [
              { street: 'Elm St', country: 'NO' },
              { street: 'Oak St', country: 'NO' },
            ],
          },
          { id: 2, address: null, previous: [] },
        ]);
        await expectNewShapeChecks(db.connectionString, before, 'B1.08');
        const verify = await runDbVerify(ctx, ['--schema-only']);
        expect(verify.exitCode, `B1.08: db verify: ${verify.stderr}`).toBe(0);
        const again = await runMigrationPlan(ctx, [
          '--from',
          latestMigrationDirName(ctx),
          '--json',
        ]);
        expect(again.exitCode, `B1.08: plan again: ${again.stderr}`).toBe(0);
        expect(parseJsonOutput<{ noOp: boolean }>(again).noOp, 'B1.08: nothing to plan').toBe(true);
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('B2: db update', () => {
    const db = useDevDatabase();

    it(
      'fills a temporary value and names the --backfill statement that chooses it',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        await emit(ctx, ADDRESS, 'B2.01');
        expect((await runDbUpdate(ctx, ['--json'])).exitCode, 'B2.02: db update').toBe(0);
        await sql(db.connectionString, ROWS);
        const before = await shapeChecks(db.connectionString);

        await emit(ctx, ADDRESS_WITH_COUNTRY, 'B2.03');
        const human = await runDbUpdate(ctx, ['--dry-run']);
        expect(human.exitCode, `B2.04: db update --dry-run: ${human.stderr}`).toBe(0);
        expect(
          `${human.stdout}${human.stderr}`,
          'B2.04: names the value and the statement',
        ).toContain(
          'Field "Address.country" would get the temporary value "" where existing data has none. To choose the value instead, plan a migration with `prisma-test migration plan --from db --backfill Address.country`; then run the migration.ts that plan writes with `node <migration directory>/migration.ts`; then run `prisma-test db migrate`.',
        );
        const update = await runDbUpdate(ctx, ['--json']);
        expect(update.exitCode, `B2.05: db update: ${JSON.stringify(engineError(update))}`).toBe(0);
        expect(
          parseJsonOutput<{ temporaryValues: readonly unknown[] }>(update).temporaryValues,
          'B2.05: one temporary value per field',
        ).toEqual([{ field: 'Address.country', value: '""' }]);
        expect(await users(db.connectionString), 'B2.05: every object is filled').toEqual([
          {
            id: 1,
            address: { street: 'Main St', country: '' },
            previous: [
              { street: 'Elm St', country: '' },
              { street: 'Oak St', country: '' },
            ],
          },
          { id: 2, address: null, previous: [] },
        ]);
        await expectNewShapeChecks(db.connectionString, before, 'B2.06');
        const verify = await runDbVerify(ctx, ['--schema-only']);
        expect(verify.exitCode, `B2.06: db verify: ${verify.stderr}`).toBe(0);
        const dryRun = await runDbUpdate(ctx, ['--dry-run', '--json']);
        expect(dryRun.exitCode, `B2.07: db update --dry-run: ${dryRun.stderr}`).toBe(0);
        expect(
          parseJsonOutput<{ operations: readonly unknown[] }>(dryRun).operations,
          'B2.07: nothing left to plan',
        ).toEqual([]);

        await emit(ctx, ADDRESS_WITH_SEEN, 'B2.08');
        const refused = await runDbUpdate(ctx, ['--json']);
        expect(refused.exitCode, 'B2.09: a DateTime field is refused').not.toBe(0);
        expect(
          JSON.stringify(engineError(refused)),
          'B2.09: names migration plan --backfill',
        ).toContain('prisma migration plan --backfill Address.seen');
      },
      timeouts.spinUpPpgDev,
    );
  });
  describe('B3: a value object that also loses a field', () => {
    const db = useDevDatabase();

    it(
      'refuses at once offering --rename then --backfill, plans the rename, and fills once the value is written after --delete --backfill',
      async () => {
        const ctx = setupJourney({
          connectionString: db.connectionString,
          createTempDir,
          contractMode: 'psl',
        });
        await emit(ctx, ADDRESS_WITH_ZIP, 'B3.01');
        const initial = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
        expect(initial.exitCode, `B3.02: plan: ${initial.stderr}`).toBe(0);
        expect((await runMigrate(ctx)).exitCode, 'B3.02: migrate').toBe(0);
        await sql(db.connectionString, ZIP_ROWS);

        await emit(ctx, ADDRESS_WITH_COUNTRY, 'B3.03');
        const initialDir = latestMigrationDirName(ctx);
        const from = ['--name', 'country', '--from', initialDir];
        const refused = await runMigrationPlan(ctx, [...from, '--json']);
        expect(refused.exitCode, 'B3.04: refused').not.toBe(0);
        expect(
          engineError(refused),
          'B3.04: offers the rename first, then the backfill',
        ).toMatchObject({
          code: 'MIGRATION.PLANNING_FAILED',
          why: expect.stringContaining('Value object field "Address.country" is required'),
          nextActions: [
            expect.objectContaining({
              label:
                'If it is a field renamed, add --rename Address.zip:Address.country. Otherwise add --backfill Address.country to write the value the plan fills them with. With --delete Address.zip, the new field still needs --backfill Address.country.',
            }),
          ],
        });
        expect(latestMigrationDirName(ctx), 'B3.04: nothing written').toBe(initialDir);

        const renamed = await runMigrationPlan(ctx, [
          ...from,
          '--rename',
          'Address.zip:Address.country',
          '--json',
        ]);
        expect(renamed.exitCode, `B3.05: plan --rename: ${renamed.stderr}`).toBe(0);
        const renameDir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
        const renameTs = readFileSync(join(renameDir, 'migration.ts'), 'utf-8');
        expect(renameTs, 'B3.05: the rename planned').toContain('this.renameStoredKey(');
        expect(renameTs, 'B3.05: no fill').not.toContain('fillStoredKey');
        rmSync(renameDir, { recursive: true });

        const planned = await runMigrationPlan(ctx, [
          ...from,
          '--delete',
          'Address.zip',
          '--backfill',
          'Address.country',
          '--json',
        ]);
        expect(planned.exitCode, `B3.06: plan --backfill: ${planned.stderr}`).toBe(0);
        expect(parseJsonOutput<{ placeholderPaths?: readonly string[] }>(planned)).toMatchObject({
          placeholderPaths: [expect.any(String)],
        });
        const dir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
        const written = readFileSync(join(dir, 'migration.ts'), 'utf-8');
        expect(
          written.split("placeholder('Address.country:value')").length,
          'B3.06: a placeholder per column and path',
        ).toBe(3);
        writeFileSync(
          join(dir, 'migration.ts'),
          written.replaceAll("placeholder('Address.country:value')", "'NO'"),
        );
        const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
        expect(
          emitted.exitCode,
          `B3.07: node migration.ts: ${emitted.stdout}${emitted.stderr}`,
        ).toBe(0);
        const migrate = await runMigrate(ctx, ['--json']);
        expect(migrate.exitCode, `B3.08: migrate: ${JSON.stringify(engineError(migrate))}`).toBe(0);

        expect(await users(db.connectionString), 'B3.08: zip removed and country filled').toEqual([
          {
            id: 1,
            address: { street: 'Main St', country: 'NO' },
            previous: [{ street: 'Elm St', country: 'NO' }],
          },
        ]);
        const again = await runMigrationPlan(ctx, [
          '--from',
          latestMigrationDirName(ctx),
          '--json',
        ]);
        expect(again.exitCode, `B3.09: plan again: ${again.stderr}`).toBe(0);
        expect(parseJsonOutput<{ noOp: boolean }>(again).noOp, 'B3.09: nothing to plan').toBe(true);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
