/**
 * A to-one relation without a foreign key may be optional over required fields, because nothing guarantees the related row: an include gives null where it is missing, and keeps the row that has the relation.
 */
import postgres from '@internal/postgres/runtime';
import { contractFromJson } from '@internal/postgres/static';
import { describe, expect, it } from 'vitest';
import { timeouts, withPushedContractRuntime } from '../sql-orm-client/integration-helpers';
import type { Contract } from './fixtures/optional-relation/generated/contract';
import contractJson from './fixtures/optional-relation/generated/contract.json' with {
  type: 'json',
};

const contract = contractFromJson<Contract>(contractJson);

describe('an optional relation over required fields', () => {
  it(
    'includes null for a missing row, and is filtered by',
    async () => {
      await withPushedContractRuntime(contract, async (runtime, url) => {
        await runtime.query(`
          insert into "user" (id, name) values (1, 'Ada');
          insert into post (id, "authorId") values (10, 1), (11, 2);
        `);
        const db = postgres({ contract, url });
        try {
          const posts = await db.orm.public.Post.include('author')
            .orderBy((post) => post.id.asc())
            .all();
          expect(posts).toEqual([
            { id: 10, authorId: 1, author: { id: 1, name: 'Ada' } },
            { id: 11, authorId: 2, author: null },
          ]);
          const orphans = await db.orm.public.Post.where((post) => post.author.none()).all();
          expect(orphans).toEqual([{ id: 11, authorId: 2 }]);
        } finally {
          await db.close();
        }
      });
    },
    timeouts.spinUpPpgDev,
  );
});
