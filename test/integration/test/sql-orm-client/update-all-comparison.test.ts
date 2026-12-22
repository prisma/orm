import { describe, expect, it } from 'vitest';
import { timeouts, withPostgresPort } from '../_harness/postgres';
import type { Contract } from '../ports/prisma/functional/blog-update/_fixture/generated/contract';
import contractJson from '../ports/prisma/functional/blog-update/_fixture/generated/contract.json' with {
  type: 'json',
};

describe('integration/updateAll with a field comparison on Postgres', () => {
  it(
    'stores the comparison as the value of a Boolean column',
    () =>
      withPostgresPort<Contract>({ contractJson }, async ({ db }) => {
        await db.public.Post.create({ title: 'a', published: false });
        await db.public.Post.create({ title: 'b', published: true });

        await db.public.Post.where((p) => p.title.neq('')).updateAll((p) => ({
          published: p.title.eq('a'),
        }));
        const rows = await db.public.Post.select('title', 'published')
          .orderBy((p) => p.title.asc())
          .all();

        expect(rows).toEqual([
          { title: 'a', published: true },
          { title: 'b', published: false },
        ]);
      }),
    timeouts.spinUpPpgDev,
  );
});
