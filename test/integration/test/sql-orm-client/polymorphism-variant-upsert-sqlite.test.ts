import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import sqlite from '@internal/sqlite/runtime';
import { contractFromJson } from '@internal/sqlite/static';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/polymorphism-sqlite/returning/generated/contract';
import contractJson from './fixtures/polymorphism-sqlite/returning/generated/contract.json' with {
  type: 'json',
};
import type { Contract as ContractWithoutReturning } from './fixtures/polymorphism-sqlite/without-returning/generated/contract';
import contractWithoutReturningJson from './fixtures/polymorphism-sqlite/without-returning/generated/contract.json' with {
  type: 'json',
};

const contracts = {
  'with RETURNING': contractFromJson<Contract>(contractJson),
  'without RETURNING': contractFromJson<ContractWithoutReturning>(contractWithoutReturningJson),
};

let directory: string;
let path: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'polymorphism-variant-upsert-'));
  path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  database.exec(
    'create table tasks (id integer primary key, title text not null, kind text not null, code text unique, severity text, effort integer)',
  );
  database.exec(
    'create table features (id integer primary key references tasks(id), priority integer not null)',
  );
  database.exec("insert into tasks (id, title, kind, severity) values (1, 'Crash', 'bug', 'high')");
  database.close();
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe.each(Object.entries(contracts))('upsert() on a variant, %s', (_name, contract) => {
  it('is refused when a row of another variant holds its key, and leaves that row unchanged', async () => {
    await using db = sqlite({ contract, path, verifyContractSignature: false });

    await expect(
      db.orm.Task.variant('chore').upsert({
        create: { id: 1, title: 'Dishes', effort: 2 },
        update: { title: 'Dishes' },
        conflictOn: ['id'],
      }),
    ).rejects.toMatchObject({
      code: 'ORM.VARIANT_KEY_CONFLICT',
      meta: { method: 'upsert()', model: 'Task', variant: 'chore' },
    });
    expect(await db.orm.Task.select('id', 'title', 'kind').all()).toEqual([
      { id: 1, title: 'Crash', kind: 'bug' },
    ]);
  });

  it('creates the row when no row holds the key, and updates a row of the variant that does', async () => {
    await using db = sqlite({ contract, path, verifyContractSignature: false });
    const chores = db.orm.Task.variant('chore').select('id', 'title', 'kind');
    const upsert = (title: string) =>
      chores.upsert({ create: { id: 2, title, effort: 2 }, update: { title }, conflictOn: ['id'] });

    expect({ created: await upsert('Dishes'), updated: await upsert('Laundry') }).toEqual({
      created: { id: 2, title: 'Dishes', kind: 'chore' },
      updated: { id: 2, title: 'Laundry', kind: 'chore' },
    });
  });
});

describe('upsert() on a variant without RETURNING', () => {
  it('is refused when a conflict value is null, since its row cannot be read back to check it', async () => {
    await using db = sqlite({
      contract: contracts['without RETURNING'],
      path,
      verifyContractSignature: false,
    });

    await expect(
      db.orm.Task.variant('chore').upsert({
        create: { id: 2, title: 'Dishes', code: null, effort: 2 },
        update: { title: 'Dishes' },
        conflictOn: ['code'],
      }),
    ).rejects.toMatchObject({
      code: 'ORM.OPERATION_UNSUPPORTED',
      meta: { method: 'upsert()', model: 'Task', variant: 'chore', reason: 'null-conflict-value' },
    });
    expect(await db.orm.Task.select('id', 'kind').all()).toEqual([{ id: 1, kind: 'bug' }]);
  });
});

describe('upsert() on a variant stored in its own table', () => {
  it('writes both tables with RETURNING, and is refused when a row of another variant holds its key', async () => {
    await using db = sqlite({
      contract: contracts['with RETURNING'],
      path,
      verifyContractSignature: false,
    });
    const features = db.orm.Task.variant('feature').select('id', 'title', 'priority');
    const upsert = (id: number, title: string, priority: number) =>
      features.upsert({ create: { id, title, priority }, update: { title, priority } });

    expect({
      created: await upsert(2, 'Dark mode', 1),
      updated: await upsert(2, 'Dark theme', 2),
    }).toEqual({
      created: { id: 2, title: 'Dark mode', priority: 1 },
      updated: { id: 2, title: 'Dark theme', priority: 2 },
    });
    await expect(upsert(1, 'Export', 3)).rejects.toMatchObject({
      code: 'ORM.VARIANT_KEY_CONFLICT',
    });
    expect({
      tasks: await db.orm.Task.select('id', 'title', 'kind').all(),
      features: await features.all(),
    }).toEqual({
      tasks: [
        { id: 1, title: 'Crash', kind: 'bug' },
        { id: 2, title: 'Dark theme', kind: 'feature' },
      ],
      features: [{ id: 2, title: 'Dark theme', priority: 2 }],
    });
  });

  it('is refused without RETURNING, as create() is, before it writes', async () => {
    await using db = sqlite({
      contract: contracts['without RETURNING'],
      path,
      verifyContractSignature: false,
    });

    await expect(
      db.orm.Task.variant('feature').upsert({
        create: { id: 2, title: 'Dark mode', priority: 1 },
        update: {},
      }),
    ).rejects.toMatchObject({
      code: 'ORM.CAPABILITY_MISSING',
      meta: { capability: 'returning', method: 'upsert()', model: 'Task', variant: 'feature' },
    });
    expect(await db.orm.Task.select('id').all()).toEqual([{ id: 1 }]);
  });
});
