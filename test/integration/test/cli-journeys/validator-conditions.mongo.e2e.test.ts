/**
 * No condition in a collection's validator goes unseen.
 *
 * Somebody adds a condition to the validator of a collection by hand, beside the contract's `$jsonSchema` or in its place. `db verify` reports it, and `db update` removes it and prints the whole validator, so that pasting the text into `mongosh` puts it back. `db migrate` stops before it changes anything, unless the migration accepts the removal.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { timeouts } from '@repo/test-utils';
import { BSON, Collection, type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type CommandResult,
  type JourneyContext,
  latestMigrationDirName,
  runContractEmit,
  runDbSchema,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoPslConfig } from '../utils/journey-workspace-helpers';

const contract = (field = '', postField = field) => `// use prisma-8

model User {
  id   ObjectId @id @map("_id")
  name String?
${field}
  @@map("users")
}

model Post {
  id    ObjectId @id @map("_id")
  title String?
${postField}
  @@map("posts")
}
`;

const CODE = 'MIGRATION.VALIDATOR_CONDITION_REMOVED';

/** Conditions that hold values JSON does not have. */
const CONDITIONS = {
  $nor: [
    { _id: new BSON.ObjectId('64b000000000000000000009') },
    { at: new Date('1999-01-01T00:00:00Z') },
    { name: new BSON.BSONRegExp('a  b', 'ix') },
  ],
  $expr: { $ne: ['$name', 'root'] },
};

function outputOf(run: CommandResult): string {
  return stripVTControlCharacters(`${run.stdout}\n${run.stderr}`);
}

/** The lines of a text that set a validator, which a user copies. The preview of a dry run writes its commands as `db.runCommand({ collMod`, so they are not among them. */
function commandsIn(text: string): readonly string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('db.runCommand({"'));
}

/** The line of a warning that sets the whole validator. */
function commandIn(text: string): string {
  const [line] = commandsIn(text);
  if (line === undefined) throw new Error(`No line for mongosh in:\n${text}`);
  return line;
}

/** Runs a line as `mongosh` does, with the functions it has for BSON values. */
async function paste(db: Db, line: string): Promise<void> {
  const collections = await db.listCollections({}, { bsonRegExp: true }).toArray();
  const evaluate = new Function('db', 'ObjectId', 'ISODate', 'BSONRegExp', `return ${line};`);
  await evaluate(
    {
      runCommand: (command: Document) => db.command(command),
      getCollectionInfos: ({ name }: { name: string }) =>
        collections.filter((info) => info.name === name),
    },
    (hex: string) => new BSON.ObjectId(hex),
    (text: string) => new Date(text),
    (pattern: string, options: string) => new BSON.BSONRegExp(pattern, options),
  );
}

describe('Journeys (MongoDB): conditions in a validator that the contract does not have', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  const created = new Set<string>();

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      instanceOpts: [
        { launchTimeout: timeouts.spinUpMongoMemoryServer, storageEngine: 'wiredTiger' },
      ],
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();
  }, timeouts.spinUpMongoMemoryServer);

  afterEach(async () => {
    for (const dir of created) await rm(dir, { recursive: true, force: true }).catch(() => {});
    created.clear();
  });

  afterAll(async () => {
    await client?.close().catch(() => {});
    await replSet?.stop().catch(() => {});
  }, timeouts.spinUpMongoMemoryServer);

  /** A project with an emitted contract, and a database that does not exist yet. */
  async function newProject(dbName: string) {
    const url = new URL(replSet.getUri());
    url.pathname = `/${dbName}`;
    const testDir = join(
      fixtureAppDir,
      `test-mongo-validator-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    created.add(testDir);
    mkdirSync(join(testDir, 'output'), { recursive: true });
    writeProjectManifest(testDir);
    const ctx: JourneyContext = {
      testDir,
      configPath: writeMongoPslConfig(testDir, url.toString()),
      outputDir: join(testDir, 'output'),
    };
    const emit = async (field?: string, postField?: string) => {
      writeFileSync(join(testDir, 'contract.prisma'), contract(field, postField), 'utf-8');
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, outputOf(emitted)).toBe(0);
    };
    await emit();
    const db = client.db(dbName);
    const validator = async (name = 'users'): Promise<Document> => {
      const [info] = await db.listCollections({ name }, { bsonRegExp: true }).toArray();
      return Reflect.get(info ?? {}, 'options')?.validator;
    };
    return { ctx, db, validator, emit };
  }

  /** A project whose database `db update` has brought to the contract. */
  async function updatedProject(dbName: string) {
    const project = await newProject(dbName);
    const updated = await runDbUpdate(project.ctx);
    expect(updated.exitCode, outputOf(updated)).toBe(0);
    expect(outputOf(updated)).not.toContain(CODE);
    return { ...project, ours: await project.validator() };
  }

  /** Plans a migration and returns the path of its `migration.ts`. */
  async function planned(
    ctx: JourneyContext,
    name: string,
    options: readonly string[] = [],
  ): Promise<string> {
    const plan = await runMigrationPlan(ctx, ['--name', name, ...options]);
    expect(plan.exitCode, outputOf(plan)).toBe(0);
    return join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
  }

  /** Changes a `migration.ts` and runs it. */
  async function rewrite(ctx: JourneyContext, dir: string, change: (source: string) => string) {
    const path = join(dir, 'migration.ts');
    const before = readFileSync(path, 'utf-8');
    const after = change(before);
    expect(after).not.toBe(before);
    writeFileSync(path, after, 'utf-8');
    const run = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
    expect(run.exitCode, outputOf(run)).toBe(0);
  }

  /** Writes the option the error of `db migrate` prints into every validator change. */
  const acceptRemoval = (stopped: CommandResult) => (source: string) => {
    const option = / (removeConditions: \{.*\})$/m.exec(outputOf(stopped))?.[1];
    if (option === undefined) throw new Error(`No option in:\n${outputOf(stopped)}`);
    return source
      .replaceAll('checkDocuments: true', () => `checkDocuments: true, ${option}`)
      .replace(
        /from '\S+\/migration';\n/,
        (line) => `${line}import { BSONRegExp, ObjectId } from 'mongodb';\n`,
      );
  };

  /** A project at its first migration, with a second one planned that changes both validators. */
  async function migratedProject(dbName: string) {
    const project = await newProject(dbName);
    await planned(project.ctx, 'initial');
    const migrated = await runMigrate(project.ctx);
    expect(migrated.exitCode, outputOf(migrated)).toBe(0);
    await project.emit('  note String?\n  @@index([note])');
    return { ...project, dir: await planned(project.ctx, 'add_note') };
  }

  it.each([
    [
      'beside the $jsonSchema',
      'validator_beside',
      true,
      ['users/validator:$nor', 'users/validator:$expr'],
    ],
    [
      'in place of the $jsonSchema',
      'validator_instead',
      false,
      ['users/validator:$nor', 'users/validator:$expr'],
    ],
  ])(
    'reports conditions %s, and prints them when db update removes them',
    async (_where, dbName, beside, paths) => {
      const { ctx, db, validator, ours } = await updatedProject(dbName);
      const byHand = { ...(beside ? ours : {}), ...CONDITIONS };
      await db.command({ collMod: 'users', validator: byHand });

      const verified = await runDbVerify(ctx);
      expect(verified.exitCode === 0, outputOf(verified)).toBe(beside);
      for (const path of paths) expect(outputOf(verified)).toContain(path);
      const strict = await runDbVerify(ctx, ['--strict']);
      expect(strict.exitCode, outputOf(strict)).not.toBe(0);
      for (const path of paths) expect(outputOf(strict)).toContain(`${path}. Somebody added`);

      const dryRun = await runDbUpdate(ctx, ['--dry-run']);
      expect(dryRun.exitCode, outputOf(dryRun)).toBe(0);
      expect(outputOf(dryRun)).toContain(
        'removes conditions the contract does not have: $nor, $expr',
      );
      expect(await validator()).toEqual(byHand);

      const updated = await runDbUpdate(ctx, ['--json']);
      expect(updated.exitCode, outputOf(updated)).toBe(0);
      const removed = updated.presented?.diagnostics?.find(({ code }) => code === CODE);
      const command = commandIn(removed?.why ?? '');
      expect(command).toBe(commandIn(outputOf(dryRun)));
      expect(await validator()).toEqual(ours);
      const strictAfter = await runDbVerify(ctx, ['--strict']);
      expect(strictAfter.exitCode, outputOf(strictAfter)).toBe(0);

      await paste(db, command);
      expect(await validator()).toEqual(byHand);
    },
  );

  it('prints the conditions beside the error of an update that stops', async () => {
    const { ctx, db, validator } = await updatedProject('validator_stops');
    await db.command({ collMod: 'users', validator: CONDITIONS });
    await db.collection('users').insertOne({ name: 5 });

    const stopped = await runDbUpdate(ctx, ['--json']);

    expect(stopped.exitCode).not.toBe(0);
    expect(outputOf(stopped)).toContain('MIGRATION.PRECHECK_FAILED');
    expect(outputOf(stopped)).toContain(CODE);
    expect(await validator()).toEqual(CONDITIONS);
  });

  it('prints a $jsonSchema somebody changed by hand', async () => {
    const { ctx, db, validator, ours } = await updatedProject('validator_changed');
    const byHand = { $jsonSchema: { ...ours['$jsonSchema'], description: 'ours' } };
    await db.command({ collMod: 'users', validator: byHand });

    const updated = await runDbUpdate(ctx);

    expect(updated.exitCode, outputOf(updated)).toBe(0);
    expect(await validator()).toEqual(ours);
    await paste(db, commandIn(outputOf(updated)));
    expect(await validator()).toEqual(byHand);
  });

  it('stops db migrate before its first operation, names every collection, and goes on once the conditions are removed', async () => {
    const { ctx, db, validator } = await migratedProject('validator_migrate_stop');
    const users = { ...(await validator('users')), ...CONDITIONS };
    const posts = { ...(await validator('posts')), $expr: CONDITIONS.$expr };
    await db.command({ collMod: 'users', validator: users });
    await db.command({ collMod: 'posts', validator: posts });
    const indexes = async () => [
      ...(await db.collection('users').indexes()),
      ...(await db.collection('posts').indexes()),
    ];
    const indexesBefore = await indexes();

    const stopped = await runMigrate(ctx);

    const output = outputOf(stopped);
    expect(stopped.exitCode).not.toBe(0);
    expect(output).toContain('MIGRATION.PRECHECK_FAILED');
    expect(output).toContain('The run stopped before its first operation');
    expect(output).toContain('Collection users:');
    expect(output).toContain('Collection posts:');
    expect(await validator('users')).toEqual(users);
    expect(await validator('posts')).toEqual(posts);
    expect(await indexes()).toEqual(indexesBefore);

    const commands = commandsIn(output);
    expect(commands).toHaveLength(4);
    for (const index of [1, 3]) await paste(db, commands[index] ?? '');
    const finished = await runMigrate(ctx);
    expect(finished.exitCode, outputOf(finished)).toBe(0);
    const verified = await runDbVerify(ctx, ['--strict']);
    expect(verified.exitCode, outputOf(verified)).toBe(0);

    const deployed = await validator('users');
    expect(deployed).not.toEqual({ $jsonSchema: Reflect.get(users, '$jsonSchema') });
    const addsBack = commands.find((line) => line.includes('getCollectionInfos({"name":"users"})'));
    await paste(db, addsBack ?? '');
    expect(await validator('users')).toEqual({ ...deployed, ...CONDITIONS });
  });

  it('removes the conditions with the option the error prints, and stops where a database holds another value', async () => {
    const { ctx, db, validator, dir } = await migratedProject('validator_migrate_accept');
    await db.command({
      collMod: 'users',
      validator: { ...(await validator('users')), ...CONDITIONS },
    });
    const production = new URL(replSet.getUri());
    production.pathname = '/validator_migrate_accept_production';
    const atProduction = ['--db', production.toString()];
    const productionDb = client.db('validator_migrate_accept_production');
    const { from } = JSON.parse(readFileSync(join(dir, 'migration.json'), 'utf-8'));
    const first = await runMigrate(ctx, [...atProduction, '--to', from]);
    expect(first.exitCode, outputOf(first)).toBe(0);
    const inProduction = {
      ...(await validator('users')),
      $expr: { $ne: ['$name', new BSON.ObjectId('64b000000000000000000008')] },
    };
    await productionDb.command({ collMod: 'users', validator: inProduction });

    await rewrite(ctx, dir, acceptRemoval(await runMigrate(ctx)));
    const migrated = await runMigrate(ctx);
    const stopped = await runMigrate(ctx, atProduction);

    expect(migrated.exitCode, outputOf(migrated)).toBe(0);
    expect(Object.keys(await validator('users'))).toEqual(['$jsonSchema']);
    expect(stopped.exitCode).not.toBe(0);
    expect(outputOf(stopped)).toContain('with another value than this database holds');
    expect(commandsIn(outputOf(stopped))[0]).toContain('ObjectId("64b000000000000000000008")');
    const [info] = await productionDb
      .listCollections({ name: 'users' }, { bsonRegExp: true })
      .toArray();
    expect(Reflect.get(info ?? {}, 'options').validator).toEqual(inProduction);
  });

  /** A project with two pending migrations, the first of which changes both validators and the second only that of `users`. */
  async function twoPending(dbName: string) {
    const project = await migratedProject(dbName);
    const second = project.dir;
    const { to } = JSON.parse(readFileSync(join(second, 'migration.json'), 'utf-8'));
    await project.emit(
      '  note String?\n  tag String?\n  @@index([note])',
      '  note String?\n  @@index([note])',
    );
    const third = await planned(project.ctx, 'add_tag', ['--from', to]);
    const recorded = async () =>
      (await project.db.collection('prisma_ledger').countDocuments({ space: 'app' })) - 1;
    return { ...project, second, third, recorded };
  }

  it('records nothing when the first of two pending migrations would remove a rule', async () => {
    const { ctx, db, validator, second, third, recorded } = await twoPending('validator_two_first');
    const users = { ...(await validator('users')), $expr: CONDITIONS.$expr };
    await db.command({ collMod: 'users', validator: users });

    const stopped = await runMigrate(ctx);

    const output = outputOf(stopped);
    expect(stopped.exitCode).not.toBe(0);
    for (const dir of [second, third]) expect(output).toContain(`of migration ${basename(dir)}`);
    expect(output).toMatch(
      /The failed apply changed nothing\. If db migrate of Prisma 8\.0\.1 stopped on this database, first follow/,
    );
    expect(output.match(/The failed apply changed nothing/g)).toHaveLength(1);
    expect(output.indexOf('changed nothing')).toBeLessThan(output.indexOf('Collection users:'));
    expect(await recorded()).toBe(0);
    expect(await validator('users')).toEqual(users);
  });

  it('records the first of two migrations when a rule added meanwhile stops the second, and goes on there', async () => {
    const { ctx, db, validator, second, third, recorded } =
      await twoPending('validator_two_second');
    const { insertOne } = Collection.prototype;
    let rules: Document | undefined;
    const spy = vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(async function (
      this: Collection,
      ...args: Parameters<typeof insertOne>
    ) {
      const result = await insertOne.apply(this, args);
      if (rules === undefined && this.collectionName === 'prisma_ledger') {
        rules = { ...(await validator('users')), ...CONDITIONS };
        await db.command({ collMod: 'users', validator: rules });
      }
      return result;
    });
    const stopped = await runMigrate(ctx).finally(() => spy.mockRestore());

    const output = outputOf(stopped);
    expect(stopped.exitCode).not.toBe(0);
    expect(output).toContain(`This run has changed nothing of migration "${basename(third)}".`);
    expect(output).toContain(
      `Migration "${basename(second)}" is recorded, so the next run starts at migration "${basename(third)}".`,
    );
    expect(await recorded()).toBe(1);
    expect(rules).toBeDefined();
    expect(await validator('users')).toEqual(rules);

    await rewrite(ctx, third, acceptRemoval(stopped));
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, outputOf(finished)).toBe(0);
    expect(outputOf(finished)).not.toContain(basename(second));
    expect(await recorded()).toBe(2);
    expect(Object.keys(await validator('users'))).toEqual(['$jsonSchema']);
    const verified = await runDbVerify(ctx, ['--strict']);
    expect(verified.exitCode, outputOf(verified)).toBe(0);
  });

  it('keeps a condition that the pending migration sets too', async () => {
    const { ctx, db, validator, dir } = await migratedProject('validator_migrate_keep');
    const { $expr } = CONDITIONS;
    await db.command({ collMod: 'users', validator: { ...(await validator('users')), $expr } });
    const stopped = await runMigrate(ctx);
    const line = /beside its own \$jsonSchema: (.*)$/m.exec(outputOf(stopped))?.[1];
    expect(line).toBe('$expr: { $ne: ["$name", "root"] }');

    await rewrite(ctx, dir, (source) =>
      source.replace(
        /(collMod\(\s*'users',\s*\{\s*validator: \{)/,
        `$1 ${line?.replaceAll('$', '$$$$')},`,
      ),
    );
    const migrated = await runMigrate(ctx);

    expect(migrated.exitCode, outputOf(migrated)).toBe(0);
    expect(await validator('users')).toMatchObject({ $expr });
    const verified = await runDbVerify(ctx);
    expect(verified.exitCode, outputOf(verified)).toBe(0);
    expect(outputOf(verified)).toContain('users/validator:$expr');
  });

  it('brings a new database past a migration that drops the condition an earlier one sets', async () => {
    const { ctx, validator, emit } = await newProject('validator_migrate_new');
    const initial = await planned(ctx, 'initial');
    await rewrite(ctx, initial, (source) =>
      source.replace(/validator: \{/, "validator: { $expr: { $ne: ['$name', 'root'] },"),
    );
    await emit('  note String?');
    const { to } = JSON.parse(readFileSync(join(initial, 'migration.json'), 'utf-8'));
    await planned(ctx, 'add_note', ['--from', to]);

    const migrated = await runMigrate(ctx);

    expect(migrated.exitCode, outputOf(migrated)).toBe(0);
    expect(Object.keys(await validator('users'))).toEqual(['$jsonSchema']);
    expect(Object.keys(await validator('posts'))).toEqual(['$jsonSchema']);
  });

  it("accepts a rule on a collection with controlPolicy 'external'", async () => {
    const { ctx, db, validator } = await newProject('validator_external');
    const fixtures = join(fixtureAppDir, 'fixtures/mongo-cli-journeys');
    const url = new URL(replSet.getUri());
    url.pathname = '/validator_external';
    copyFileSync(
      join(fixtures, 'contract-external-auth-users.ts'),
      join(ctx.testDir, 'contract.ts'),
    );
    writeFileSync(
      ctx.configPath,
      readFileSync(join(fixtures, 'prisma.config.with-db.ts'), 'utf-8').replace('{{DB_URL}}', () =>
        url.toString(),
      ),
    );
    const emitted = await runContractEmit(ctx);
    expect(emitted.exitCode, outputOf(emitted)).toBe(0);
    await db.createCollection('auth_users', { validator: CONDITIONS });

    const updated = await runDbUpdate(ctx);
    expect(updated.exitCode, outputOf(updated)).toBe(0);
    expect(await validator('auth_users')).toEqual(CONDITIONS);
    const strict = await runDbVerify(ctx, ['--strict']);
    expect(strict.exitCode, outputOf(strict)).toBe(0);
  });

  it('prints each condition with db schema so that pasting it restores it, on a database with a pending migration', async () => {
    const { ctx, db, validator } = await migratedProject('validator_schema');
    const ours = await validator();
    const rules = {
      ...CONDITIONS,
      name: { $type: 'string', $regex: '^a', $ne: 'admin' },
    };
    await db.command({ collMod: 'users', validator: { ...ours, ...rules } });

    const shown = await runDbSchema(ctx);

    expect(shown.exitCode, outputOf(shown)).toBe(0);
    const printed = [...outputOf(shown).matchAll(/ condition (\{.*\})$/gm)].map(([, text]) => text);
    expect(printed, outputOf(shown)).toHaveLength(3);
    await db.command({ collMod: 'users', validator: ours });
    const spread = printed.map((text) => `...${text}`).join(',');
    await paste(
      db,
      `db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"})[0].options.validator,${spread}}})`,
    );
    expect(await validator()).toEqual({ ...ours, ...rules });
  });
});
