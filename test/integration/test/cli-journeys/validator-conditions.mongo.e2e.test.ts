/**
 * No condition in a collection's validator goes unseen.
 *
 * Somebody adds a condition to the validator of a collection by hand, beside the contract's `$jsonSchema` or in its place. `db verify` reports it, and `db update` removes it and prints a line for `mongosh` that puts it back. `db migrate` stops before it removes it, and each way on that the error gives leads to a finished run.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { timeouts } from '@repo/test-utils';
import { BSON, type Db, type Document, MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { fixtureAppDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type CommandResult,
  type JourneyContext,
  latestMigrationDirName,
  latestMigrationToHash,
  runContractEmit,
  runDbInit,
  runDbSchema,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { writeMongoExtensionConfig, writeMongoPslConfig } from '../utils/journey-workspace-helpers';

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

/** The line of a warning that adds the conditions. */
function commandIn(text: string): string {
  const [line] = commandsIn(text);
  if (line === undefined) throw new Error(`No line for mongosh in:\n${text}`);
  return line;
}

/** Runs a line as `mongosh` does, with the functions it has for BSON values. */
async function paste(db: Db, line: string): Promise<void> {
  const [plain, exact] = await Promise.all(
    [false, true].map((bsonRegExp) => db.listCollections({}, { bsonRegExp }).toArray()),
  );
  const evaluate = new Function('db', 'ObjectId', 'ISODate', 'BSONRegExp', `return ${line};`);
  await evaluate(
    {
      runCommand: (command: Document) => db.command(command),
      getCollectionInfos: ({ name }: { name: string }, options?: { bsonRegExp: boolean }) =>
        (options?.bsonRegExp ? exact : plain)?.filter((info) => info.name === name),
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
    return { ctx, db, validator, emit, url: url.toString() };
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
      for (const path of paths) expect(outputOf(verified)).toContain(`${path}. Somebody added`);
      if (!beside) {
        const failed = await runDbVerify(ctx, ['--json']);
        const [difference] = failed.presented?.diagnostics ?? [];
        for (const path of paths) expect(difference?.why).toContain(`${path}. Somebody added`);
        expect(difference?.nextActions?.[0]?.label).toContain('Decide first whether');
        const signed = await runDbSign(ctx);
        expect(signed.exitCode, outputOf(signed)).not.toBe(0);
        const text = outputOf(signed).replace(/\s+/g, ' ');
        for (const path of paths) expect(text).toContain(`${path}. Somebody added`);
        expect(text.indexOf('Decide first whether')).toBeGreaterThan(-1);
        expect(text.indexOf('Decide first whether')).toBeLessThan(
          text.indexOf('If it may be deleted'),
        );
      }
      const strict = await runDbVerify(ctx, ['--strict']);
      expect(strict.exitCode, outputOf(strict)).not.toBe(0);
      for (const path of paths) expect(outputOf(strict)).toContain(`${path}. Somebody added`);
      expect(outputOf(strict).replace(/\s+/g, ' ')).toContain(
        'Decide first whether what only the database has may be deleted',
      );

      const initialized = await runDbInit(ctx);
      expect(initialized.exitCode === 0, outputOf(initialized)).toBe(beside);
      expect(await validator()).toEqual(byHand);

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

      const other = { ...ours, name: { $regex: new BSON.BSONRegExp('a  b', 'ix') } };
      await db.command({ collMod: 'users', validator: other });
      await paste(db, command);
      expect(await validator()).toEqual({ ...other, ...CONDITIONS });
    },
  );

  it('removes a condition that holds a reference to another database, and prints it', async () => {
    const { ctx, db, validator, ours } = await updatedProject('validator_reference');
    const owner = new BSON.DBRef('users', new BSON.ObjectId('64b000000000000000000009'), 'other');
    await db.command({ collMod: 'users', validator: { ...ours, $nor: [{ owner }] } });

    const updated = await runDbUpdate(ctx);

    expect(updated.exitCode, outputOf(updated)).toBe(0);
    const removed = updated.presented?.diagnostics?.find(({ code }) => code === CODE);
    expect(commandIn(removed?.why ?? '')).toContain('"$db":"other"');
    expect(await validator()).toEqual(ours);
  });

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

  /** A project at its first migration, with documents and a rule added by hand, and a second migration planned that renames a field in every document before it changes the validator. */
  async function stoppedProject(dbName: string, rules: Document = CONDITIONS) {
    const project = await newProject(dbName);
    const { ctx, db, validator, emit } = project;
    await emit('  nick String?');
    await planned(ctx, 'initial');
    const migrated = await runMigrate(ctx);
    expect(migrated.exitCode, outputOf(migrated)).toBe(0);
    await db
      .collection('users')
      .insertMany([{ name: 'Ada', nick: 'a' }, { name: 'Bob', nick: 'b' }, { name: 'Cleo' }]);
    const before = { ...(await validator()), ...rules };
    await db.command({ collMod: 'users', validator: before });
    await emit('  handle String?');
    const dir = await planned(ctx, 'rename_nick', [
      '--rename',
      'User.nick:User.handle',
      '--rename',
      'Post.nick:Post.handle',
    ]);

    const stopped = await runMigrate(ctx);

    const output = outputOf(stopped);
    expect(stopped.exitCode, output).not.toBe(0);
    expect(output).toContain('MIGRATION.PRECHECK_FAILED');
    const names = Object.keys(rules);
    expect(output).toContain(
      `would remove the ${names.length === 1 ? 'condition' : 'conditions'} ${names.join(', ')}`,
    );
    expect(await validator()).toEqual(before);
    const users = () =>
      db
        .collection('users')
        .find({}, { projection: { _id: 0 } })
        .sort({ name: 1 })
        .toArray();
    const renamed = [{ name: 'Ada', handle: 'a' }, { name: 'Bob', handle: 'b' }, { name: 'Cleo' }];
    expect(await users()).toEqual(renamed);
    return { ...project, dir, output, users, renamed };
  }

  it('finishes a stopped migration after the line that removes the conditions, and the other line adds them back', async () => {
    const { ctx, db, validator, output, users, renamed } = await stoppedProject('validator_go');
    const [adds, removes] = commandsIn(output);

    await paste(db, removes ?? '');
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, outputOf(finished)).toBe(0);
    expect(await users()).toEqual(renamed);
    const deployed = await validator();
    const verified = await runDbVerify(ctx, ['--strict']);
    expect(verified.exitCode, outputOf(verified)).toBe(0);
    await paste(db, adds ?? '');
    expect(await validator()).toEqual({ ...deployed, ...CONDITIONS });
  });

  it('finishes a stopped migration once it sets the conditions, too', async () => {
    const { ctx, validator, dir, output, users, renamed } = await stoppedProject('validator_stay');
    const text = /Write beside the \$jsonSchema: (.*)$/m.exec(output)?.[1];
    expect(text, output).toBeDefined();

    await rewrite(ctx, dir, (source) =>
      source
        .replace(/(collMod\(\s*'users',\s*\{\s*validator: \{)/, (start) => `${start} ${text},`)
        .replace(
          /from '\S+\/migration';\n/,
          (line) => `${line}import { BSONRegExp, ObjectId } from '@prisma/orm-mongo/bson';\n`,
        ),
    );
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, outputOf(finished)).toBe(0);
    expect(await users()).toEqual(renamed);
    expect(await validator()).toMatchObject(CONDITIONS);
    const verified = await runDbVerify(ctx);
    expect(verified.exitCode, outputOf(verified)).toBe(0);
    expect(outputOf(verified)).toContain('users/validator:$expr');
  });

  it('finishes a stopped migration that sets a condition under the new name of its field, after the line that removes the one on the old name', async () => {
    const { ctx, db, validator, dir, output, users, renamed } = await stoppedProject(
      'validator_renamed_field',
      { nick: { $ne: 'root' } },
    );
    expect(output).toContain(
      'If you write it into the migration.ts with another field, also run the line that removes it from this database.',
    );

    await rewrite(ctx, dir, (source) =>
      source.replace(
        /(collMod\(\s*'users',\s*\{\s*validator: \{)/,
        (start) => `${start} handle: { $ne: 'root' },`,
      ),
    );
    await paste(db, commandsIn(output)[1] ?? '');
    const finished = await runMigrate(ctx);

    expect(finished.exitCode, outputOf(finished)).toBe(0);
    expect(await users()).toEqual(renamed);
    const kept = await validator();
    expect(Object.keys(kept).sort()).toEqual(['$jsonSchema', 'handle']);
    expect(kept['handle']).toEqual({ $ne: 'root' });
  });

  it('stops at a migration that drops a condition an earlier, deployed one set, and goes on after the line that removes it', async () => {
    const { ctx, db, validator, emit } = await newProject('validator_drop_later');
    await rewrite(ctx, await planned(ctx, 'initial'), (source) =>
      source.replace(
        /(createCollection\('users', \{\s*validator: \{)/,
        (start) => `${start} $expr: { $ne: ['$name', 'root'] },`,
      ),
    );
    const deployed = await runMigrate(ctx);
    expect(deployed.exitCode, outputOf(deployed)).toBe(0);
    const withRule = await validator();
    expect(Object.keys(withRule).sort()).toEqual(['$expr', '$jsonSchema']);
    await emit('  note String?');
    await planned(ctx, 'drop_rule');

    const stopped = await runMigrate(ctx);

    expect(stopped.exitCode, outputOf(stopped)).not.toBe(0);
    expect(outputOf(stopped)).toContain('would remove the condition $expr');
    expect(await validator()).toEqual(withRule);
    await paste(db, commandsIn(outputOf(stopped))[1] ?? '');
    const finished = await runMigrate(ctx);
    expect(finished.exitCode, outputOf(finished)).toBe(0);
    expect(Object.keys(await validator())).toEqual(['$jsonSchema']);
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

  it("stops db update at an extension's migration, and goes on after the line that removes the condition", async () => {
    const pack = await newProject('validator_pack');
    const app = await newProject('validator_app');
    const { ctx, db, validator } = app;
    writeMongoExtensionConfig(ctx.testDir, app.url, 'audit');
    writeFileSync(
      join(ctx.testDir, 'contract.prisma'),
      '// use prisma-8\n\nmodel Login {\n  id ObjectId @id @map("_id")\n  @@map("logins")\n}\n',
      'utf-8',
    );
    /** Brings the extension's contract and migrations into the application. */
    const release = async () => {
      const read = (...path: readonly string[]) =>
        JSON.parse(readFileSync(join(pack.ctx.testDir, ...path), 'utf-8'));
      const migrations = readdirSync(join(pack.ctx.testDir, 'migrations/app'))
        .filter((name) => /^\d{8}T\d{4}_/.test(name))
        .sort()
        .map((dirName) => ({
          dirName,
          metadata: read('migrations/app', dirName, 'migration.json'),
          ops: read('migrations/app', dirName, 'ops.json'),
        }));
      const space = {
        contractJson: read('output/contract.json'),
        migrations,
        headRef: { formatVersion: 1, hash: latestMigrationToHash(pack.ctx), invariants: [] },
      };
      writeFileSync(join(ctx.testDir, 'extension.json'), JSON.stringify(space), 'utf-8');
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, outputOf(emitted)).toBe(0);
    };
    await planned(pack.ctx, 'initial');
    await release();
    const first = await runDbUpdate(ctx);
    expect(first.exitCode, outputOf(first)).toBe(0);
    const byHand = { ...(await validator()), ...CONDITIONS };
    await db.command({ collMod: 'users', validator: byHand });
    await pack.emit('  note String?');
    await planned(pack.ctx, 'add_note', ['--from', latestMigrationToHash(pack.ctx)]);
    await release();

    const stopped = await runDbUpdate(ctx);

    const output = outputOf(stopped);
    expect(stopped.exitCode, output).not.toBe(0);
    expect(output).toContain('would remove the conditions $nor, $expr');
    expect(output).toContain('The migration comes from an extension');
    expect(await validator()).toEqual(byHand);
    const [adds, removes] = commandsIn(output);
    await paste(db, removes ?? '');
    const finished = await runDbUpdate(ctx);
    expect(finished.exitCode, outputOf(finished)).toBe(0);
    const updated = await validator();
    expect(updated).not.toEqual(byHand);
    await paste(db, adds ?? '');
    expect(await validator()).toEqual({ ...updated, ...CONDITIONS });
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
      `db.runCommand({"collMod":"users","validator":{...db.getCollectionInfos({"name":"users"},{"bsonRegExp":true})[0].options.validator,${spread}}})`,
    );
    expect(await validator()).toEqual({ ...ours, ...rules });
  });
});
