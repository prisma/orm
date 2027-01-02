import { readFileSync } from 'node:fs';
import type {
  AnyMongoTypeMaps,
  MongoContract,
  MongoContractWithTypeMaps,
} from '@internal/mongo-contract';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { timeouts, withMongoPort } from '../../_harness/mongo';

const contractJson: unknown = JSON.parse(
  readFileSync(new URL('./8.0.1/contract.json', import.meta.url), 'utf8'),
);

type Document = { readonly _id: string } & Record<string, unknown>;

interface Pet {
  readonly id: string;
}

interface Owner {
  readonly id: string;
  readonly listedPet: Pet | null;
  readonly sittingForEmails: readonly Pet[];
}

interface OwnersRoot {
  include(relation: string): OwnersRoot;
  orderBy(order: { readonly id: 1 }): OwnersRoot;
  limit(count: number): OwnersRoot;
  all(): { toArray(): Promise<Owner[]> };
}

function withStoredContract(
  run: (owners: OwnersRoot, mongoDb: Db) => Promise<void>,
): Promise<void> {
  return withMongoPort<MongoContractWithTypeMaps<MongoContract, AnyMongoTypeMaps>>(
    { contractJson },
    async ({ db, mongoDb }) => {
      const { owners } = db as unknown as { readonly owners: OwnersRoot };
      await run(owners.orderBy({ id: 1 }), mongoDb);
    },
  );
}

const ids = (related: readonly Pet[]) => related.map(({ id }) => id).sort();

describe('include() on a contract 8.0.1 stored with a join that is now refused', () => {
  it(
    'returns a document once, with one of its matches, when a relation to one document joins a list',
    () =>
      withStoredContract(async (owners, mongoDb) => {
        await mongoDb.collection<Document>('owners').insertMany([
          { _id: 'o1', petIds: ['a', 'b'] },
          { _id: 'o2', petIds: [] },
        ]);
        await mongoDb.collection<Document>('pets').insertMany([{ _id: 'a' }, { _id: 'b' }]);
        const read = async (query: OwnersRoot) =>
          (await query.include('listedPet').all().toArray()).map(({ id, listedPet }) => [
            id,
            listedPet,
          ]);

        const rows = [
          ['o1', { id: expect.stringMatching(/^[ab]$/), sitterEmails: null }],
          ['o2', null],
        ];
        expect({ all: await read(owners), limit: await read(owners.limit(2)) }).toEqual({
          all: rows,
          limit: rows,
        });
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'loads the documents that share a value which is not null, when both keys are lists',
    () =>
      withStoredContract(async (owners, mongoDb) => {
        const unchecked = { bypassDocumentValidation: true };
        await mongoDb
          .collection<Document>('owners')
          .insertMany(
            [
              { _id: 'empty', emails: [] },
              { _id: 'lists', emails: ['d', 'e'] },
              { _id: 'missing' },
              { _id: 'nullInList', emails: [null, 'e'] },
              { _id: 'single', emails: 'd' },
            ],
            unchecked,
          );
        await mongoDb
          .collection<Document>('pets')
          .insertMany(
            [
              { _id: 'd1', sitterEmails: [null, 'd'] },
              { _id: 'd2', sitterEmails: ['d', 'e'] },
              { _id: 'e1', sitterEmails: ['e'] },
              { _id: 'emptyList', sitterEmails: [] },
              { _id: 'missing' },
              { _id: 'null', sitterEmails: null },
              { _id: 'nullInList', sitterEmails: [null] },
              { _id: 'single', sitterEmails: 'd' },
            ],
            unchecked,
          );

        const rows = await owners.include('sittingForEmails').all().toArray();

        expect(rows.map((row) => [row.id, ids(row.sittingForEmails)])).toEqual([
          ['empty', []],
          ['lists', ['d1', 'd2', 'e1', 'single']],
          ['missing', []],
          ['nullInList', ['d2', 'e1']],
          ['single', ['d1', 'd2', 'single']],
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
