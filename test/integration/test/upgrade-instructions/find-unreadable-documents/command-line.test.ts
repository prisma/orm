import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineContract, field, model, rel, type } from '@internal/mongo/contract-builder';
import { mongoTargetDescriptor } from '@internal/target-mongo/control';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { dirname, join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shoutPack } from './shout-extension';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(
  here,
  '../../../../..',
  'skills/prisma-8/references/scripts/find-unreadable-documents.ts',
);
const extensionModule = join(here, 'shout-extension.ts');
/** A folder whose packages include `@prisma/orm-mongo`, as an application's do. */
const application = join(here, '../../cli-journeys');
const packageJson = join(here, '../../../package.json');
const id = '65f0000000000000000000a1';

const files = mkdtempSync(join(tmpdir(), 'find-unreadable-documents-'));
function contractFile(name: string, contract: unknown): string {
  const path = join(files, `${name}.json`);
  const json = mongoTargetDescriptor.contractSerializer.serializeContract(contract as never);
  writeFileSync(path, JSON.stringify(json));
  return path;
}
const _id = field.scalar(type.ObjectId());
const shop = contractFile(
  'shop',
  defineContract({
    models: {
      User: model('User', {
        collection: 'users',
        fields: { _id, email: field.scalar(type.String()), age: field.scalar(type.Int()) },
      }),
      Visit: model('Visit', {
        collection: 'visits',
        fields: { _id, at: field.scalar(type.DateInstant()) },
      }),
    },
  }),
);
const Owner = model('User', { collection: 'users', fields: { _id } });
const joined = contractFile(
  'joined',
  defineContract({
    models: {
      User: Owner,
      Order: model('Order', {
        collection: 'orders',
        fields: { _id, userId: field.scalar(type.String()) },
        relations: { user: rel.belongsTo(Owner, { from: 'userId', to: Owner.ref('_id') }) },
      }),
    },
  }),
);
const shouting = contractFile(
  'shouting',
  defineContract({ extensions: { shout: shoutPack } }, ({ field, model, type }) => ({
    models: {
      Greeting: model('Greeting', {
        collection: 'greetings',
        fields: { _id: field.scalar(type.ObjectId()), text: field.scalar(type.shout.Text()) },
      }),
    },
  })),
);

let server: MongoMemoryServer;
let client: MongoClient;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  client = await new MongoClient(server.getUri()).connect();
}, timeouts.spinUpMongoMemoryServer);

afterAll(async () => {
  await client?.close();
  await server?.stop();
  rmSync(files, { recursive: true, force: true });
}, timeouts.spinUpMongoMemoryServer);

function run(database: string, ...args: string[]) {
  return runIn(application, database, ...args);
}

function runIn(cwd: string, database: string, ...args: string[]) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd,
      // pnpm sets NODE_PATH, and packages would then resolve from any folder.
      env: {
        ...process.env,
        NODE_PATH: '',
        DATABASE_URL: `${server.getUri()}${database}`,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

describe('the find-unreadable-documents command', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  it('exits with 1 and names what a read refuses, without the stored value', async () => {
    await client
      .db('damaged')
      .collection('users')
      .insertMany([
        { _id: new ObjectId(id), email: 'ada@example.com', age: 'thirty' },
        { email: 'bob@example.com', age: 30 },
      ]);
    const plain = await run('damaged', shop);
    expect(plain).toEqual({
      status: 1,
      stderr: '',
      stdout: `Database: damaged

Documents read:
  users (collection users): 2
  visits (collection visits): none. Is the collection empty or misspelt?

A read with this contract refuses these documents:

users: age (collection users): value-refused in 1 document
  _id: ${id}
  stored: string

Not checked: embedded models, the length of a vector, and relations whose document is gone.
`,
    });
    expect((await run('damaged', shop, '--values')).stdout).toContain('received string "thirty"');
  });

  it('exits with 0 when every document fits, a Temporal field included', async () => {
    await client
      .db('sound')
      .collection('visits')
      .insertOne({ at: new Date(0) });
    const { status, stdout } = await run('sound', shop);
    expect({ status, stdout }).toEqual({
      status: 0,
      stdout: expect.stringContaining('refuses none of these documents'),
    });
  });

  it('exits with 2 when it read nothing', async () => {
    expect(await run('mispelt', shop)).toEqual({
      status: 2,
      stdout: '',
      stderr: expect.stringContaining('No documents were found in the database "mispelt"'),
    });
  });

  it.each([
    ['a URL without a database', '', [shop], 'DATABASE_URL names no database'],
    [
      'a collection the contract lacks',
      'damaged',
      [shop, '--collection', 'x'],
      'no collection "x"',
    ],
    ['no contract', 'damaged', [], 'Usage: '],
    ['a file that is no contract', 'damaged', [packageJson], 'package.json is not a contract'],
    [
      'an empty collection',
      'damaged',
      [shop, '--collection', 'visits'],
      'No documents were found in the collection "visits" of the database "damaged".',
    ],
    ['a contract file that is not there', 'damaged', [join(files, 'none.json')], 'none.json'],
    ['an unknown option', 'damaged', [shop, '--limit', '5'], '--limit'],
    ['a missing module', 'damaged', [shop, '--extensions', join(files, 'none.ts')], 'none.ts'],
    ['an option the driver does not know', 'damaged?nonsense=1', [shop], 'nonsense'],
  ])('exits with 2 for %s', async (_what, database, args, message) => {
    expect(await run(database, ...args)).toEqual({
      status: 2,
      stdout: '',
      stderr: expect.stringContaining(message),
    });
  });

  it('exits with 2 in a folder without the client, and says where to run it', async () => {
    expect(await runIn(files, 'damaged', shop)).toEqual({
      status: 2,
      stdout: '',
      stderr: expect.stringContaining('Run the script from the root of the application.'),
    });
  });

  it('names a relation of different types although the database is empty', async () => {
    expect(await run('mispelt', joined)).toEqual({
      status: 2,
      stdout: expect.stringContaining('Order.userId is stored as string, and User._id as objectId'),
      stderr: expect.stringContaining('No documents were found'),
    });
  });

  describe('with a contract that needs an extension', () => {
    beforeAll(async () => {
      await client
        .db('loud')
        .collection('greetings')
        .insertMany([{ text: 'HI' }, { text: 'no' }]);
      await client
        .db('early')
        .collection('greetings')
        .insertMany([{ text: 'no' }, { text: 'BREAK' }]);
      await client
        .db('broken')
        .collection('greetings')
        .insertMany([...Array.from({ length: 500 }, () => ({ text: 'no' })), { text: 'BREAK' }]);
    });

    it('asks for the extensions when it is not given them', async () => {
      expect(await run('loud', shouting)).toMatchObject({
        status: 2,
        stderr: expect.stringContaining('--extensions ./extensions.ts'),
      });
    });

    it('reads through the codec of the extension', async () => {
      expect(await run('loud', shouting, '--extensions', extensionModule)).toMatchObject({
        status: 1,
        stdout: expect.stringContaining(
          'greetings: text (collection greetings): value-refused in 1 document',
        ),
      });
    });

    it.each([
      ['a later batch', 'broken', 'value-refused in 500 documents'],
      ['the first batch', 'early', 'value-refused in 1 document'],
    ])(
      'prints what it had found when it stops in %s, and exits with 2',
      async (_what, database, found) => {
        expect(await run(database, shouting, '--extensions', extensionModule)).toMatchObject({
          status: 2,
          stdout: expect.stringContaining(found),
          stderr: expect.stringContaining('The check did not finish: The codec broke.'),
        });
      },
    );
  });
});
