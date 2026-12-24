import mongoRuntimeAdapter from '@internal/adapter-mongo/runtime';
import mongoRuntimeDriver from '@internal/driver-mongo/runtime';
import type { MongoExecutionContext } from '@internal/mongo-query-ast/execution';
import {
  createMongoExecutionContext,
  createMongoExecutionStack,
  createMongoRuntime,
  type MongoRuntime,
} from '@internal/mongo-runtime';
import mongoRuntimeTarget from '@internal/target-mongo/runtime';
import { timeouts } from '@repo/test-utils';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import ormContractJson from '../../../../1-foundation/mongo-contract/test/fixtures/orm-contract.json';
import { all } from '../../src/all';
import { mongoOrm } from '../../src/mongo-orm';

const contract = ormContractJson as unknown as Contract;

describe('Mongo ORM polymorphism integration', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  let replSet: MongoMemoryReplSet;
  let client: MongoClient;
  let runtime: MongoRuntime;
  let context: MongoExecutionContext<typeof contract>;
  const dbName = 'polymorphism_test';

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    client = new MongoClient(replSet.getUri());
    await client.connect();

    const stack = createMongoExecutionStack({
      target: mongoRuntimeTarget,
      adapter: mongoRuntimeAdapter,
      driver: mongoRuntimeDriver,
    });
    context = createMongoExecutionContext({ contract, stack });
    const driver = stack.driver.create();
    await driver.connect({ kind: 'url', url: replSet.getUri(), dbName });
    runtime = createMongoRuntime({ context, adapter: stack.adapter.create(stack), driver });
  }, timeouts.spinUpMongoMemoryServer);

  beforeEach(async () => {
    await client.db(dbName).dropDatabase();
  });

  afterAll(async () => {
    await Promise.allSettled([runtime?.close(), client?.close(), replSet?.stop()]);
  }, timeouts.spinUpMongoMemoryServer);

  it('base query returns rows with discriminator values', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.create({
      title: 'Fix crash',
      type: 'bug',
      assigneeId: user._id as string,
    } as never);
    await orm.tasks.create({
      title: 'Add login',
      type: 'feature',
      assigneeId: user._id as string,
    } as never);

    const tasks = await orm.tasks.all();
    expect(tasks).toHaveLength(2);
    const types = tasks.map((t) => t.type).sort();
    expect(types).toEqual(['bug', 'feature']);
  });

  it('variant("bug") filters to only Bug rows', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.create({
      title: 'Fix crash',
      type: 'bug',
      assigneeId: user._id as string,
    } as never);
    await orm.tasks.create({
      title: 'Add login',
      type: 'feature',
      assigneeId: user._id as string,
    } as never);

    const bugs = await orm.tasks.variant('bug').all();
    expect(bugs).toHaveLength(1);
    expect(bugs[0]!.type).toBe('bug');
    expect(bugs[0]!.title).toBe('Fix crash');
  });

  it('variant("feature") filters to only Feature rows', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.create({
      title: 'Fix crash',
      type: 'bug',
      assigneeId: user._id as string,
    } as never);
    await orm.tasks.create({
      title: 'Add login',
      type: 'feature',
      assigneeId: user._id as string,
    } as never);

    const features = await orm.tasks.variant('feature').all();
    expect(features).toHaveLength(1);
    expect(features[0]!.type).toBe('feature');
    expect(features[0]!.title).toBe('Add login');
  });

  it('variant create injects discriminator and persists it', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    const bug = await orm.tasks.variant('bug').create({
      title: 'Null pointer',
      severity: 'critical',
      assigneeId: user._id as string,
    } as never);

    expect((bug as Record<string, unknown>)['type']).toBe('bug');

    const doc = await client.db(dbName).collection('tasks').findOne({ title: 'Null pointer' });
    expect(doc).not.toBeNull();
    expect(doc!['type']).toBe('bug');
    expect(doc!['severity']).toBe('critical');
  });

  it('round-trip: create via variant, read back via base', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.variant('bug').create({
      title: 'Memory leak',
      severity: 'high',
      assigneeId: user._id as string,
    } as never);

    await orm.tasks.variant('feature').create({
      title: 'Dashboard',
      priority: 'p1',
      targetRelease: 'v2.0',
      assigneeId: user._id as string,
    } as never);

    const allTasks = await orm.tasks.all();
    expect(allTasks).toHaveLength(2);

    const sorted = [...allTasks].sort((a, b) => a.title.localeCompare(b.title));
    expect(sorted[0]).toMatchObject({ title: 'Dashboard', type: 'feature' });
    expect(sorted[1]).toMatchObject({ title: 'Memory leak', type: 'bug' });
  });

  it('non-polymorphic model unaffected by polymorphism changes', async () => {
    const orm = mongoOrm({ context, runtime });

    await orm.users.createAll([
      {
        name: 'Alice',
        email: 'alice@test.com',
        loginCount: 0,
        tags: [] as string[],
        homeAddress: null,
      },
      {
        name: 'Bob',
        email: 'bob@test.com',
        loginCount: 0,
        tags: [] as string[],
        homeAddress: null,
      },
    ]);

    const users = await orm.users.all();
    expect(users).toHaveLength(2);
    const names = users.map((u) => u.name).sort();
    expect(names).toEqual(['Alice', 'Bob']);
  });

  it('variant().first() returns narrowed result', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.variant('bug').create({
      title: 'Fix crash',
      severity: 'high',
      assigneeId: user._id as string,
    } as never);

    const bug = await orm.tasks.variant('bug').first();
    expect(bug).not.toBeNull();
    expect(bug!.type).toBe('bug');
    expect(bug!.title).toBe('Fix crash');
  });

  it('variant createAll injects discriminator into each document', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });

    await orm.tasks.variant('bug').createAll([
      { title: 'Bug 1', severity: 'low', assigneeId: user._id as string },
      { title: 'Bug 2', severity: 'high', assigneeId: user._id as string },
    ] as never);

    const bugs = await orm.tasks.variant('bug').all();
    expect(bugs).toHaveLength(2);
    for (const b of bugs) {
      expect(b.type).toBe('bug');
    }

    const allTasks = await orm.tasks.all();
    expect(allTasks).toHaveLength(2);
  });
  it('a variant is no filter for a write, and where(all()) after it changes every document of the variant', async () => {
    const orm = mongoOrm({ context, runtime });
    const user = await orm.users.create({
      name: 'Alice',
      email: 'alice@test.com',
      loginCount: 0,
      tags: [] as string[],
      homeAddress: null,
    });
    for (const type of ['bug', 'bug', 'feature']) {
      await orm.tasks.create({ title: type, type, assigneeId: user._id as string } as never);
    }

    expect(() => orm.tasks.variant('bug').deleteAll()).toThrow(
      expect.objectContaining({ code: 'ORM.WHERE_MISSING' }),
    );
    await expect(
      orm.tasks.variant('bug').upsert({
        create: { title: 'new', assigneeId: user._id as string } as never,
        update: { title: 'changed' },
      }),
    ).rejects.toMatchObject({ code: 'ORM.WHERE_MISSING' });
    expect(await orm.tasks.all()).toHaveLength(3);

    const deleted = await orm.tasks.variant('bug').where(all()).deleteAll().toArray();
    expect(deleted.map((task) => task.type)).toEqual(['bug', 'bug']);
    expect((await orm.tasks.all()).map((task) => task.type)).toEqual(['feature']);
  });

  it('decodes variant-only fields when reading the base collection without .variant(...)', async () => {
    const contractWithVariantField = structuredClone(ormContractJson) as unknown as {
      domain: {
        namespaces: {
          unbound: {
            models: Record<
              string,
              {
                fields: Record<string, unknown>;
                storage: { fields: Record<string, unknown> };
              }
            >;
          };
        };
      };
    };
    const unbound = contractWithVariantField.domain.namespaces['unbound'];
    if (unbound === undefined) throw new Error('fixture has no unbound namespace');
    const bugModel = unbound.models['Bug'];
    if (bugModel === undefined) throw new Error('fixture has no Bug model');
    bugModel.fields['ownerId'] = {
      type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
      nullable: false,
      many: false,
    };
    bugModel.storage.fields['ownerId'] = { field: 'ownerId' };

    const customContract = contractWithVariantField as unknown as typeof contract;
    const customStack = createMongoExecutionStack({
      target: mongoRuntimeTarget,
      adapter: mongoRuntimeAdapter,
      driver: mongoRuntimeDriver,
    });
    const customContext = createMongoExecutionContext({
      contract: customContract,
      stack: customStack,
    });
    const customDriver = customStack.driver.create();
    await customDriver.connect({ kind: 'url', url: replSet.getUri(), dbName });
    const customRuntime = createMongoRuntime({
      context: customContext,
      adapter: customStack.adapter.create(customStack),
      driver: customDriver,
    });
    try {
      const ownerId = new ObjectId('65f0000000000000000000b1');
      const assigneeId = new ObjectId('65f0000000000000000000b2');
      await client
        .db(dbName)
        .collection('tasks')
        .insertMany([
          {
            title: 'Crash',
            type: 'bug',
            severity: 'high',
            ownerId,
            assigneeId,
          },
          {
            title: 'Login',
            type: 'feature',
            priority: 'p1',
            assigneeId,
          },
        ]);

      const orm = mongoOrm({ context: customContext, runtime: customRuntime });
      const tasks = await orm.tasks.all();
      const bug = tasks.find((task) => task.type === 'bug') as unknown as Record<string, unknown>;
      expect(bug['ownerId']).toBe(ownerId.toHexString());
    } finally {
      await customRuntime.close();
    }
  });
});
