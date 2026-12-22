#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/75bf4deb5039ec01bd42f1e78bf234f04232c858956c488b2ad7b484b565e182/contract';
import startContract from '../../snapshots/75bf4deb5039ec01bd42f1e78bf234f04232c858956c488b2ad7b484b565e182/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c99b9a0b4a1d81c30695c35cd61474e8fd654fb4fdd7f7cf5d737f61e68b689a/contract';
import endContract from '../../snapshots/c99b9a0b4a1d81c30695c35cd61474e8fd654fb4fdd7f7cf5d737f61e68b689a/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import pgvector from '@prisma/orm-extension-pgvector/runtime';

const { sql: db } = postgres({
  contract: contractFromJson<End>(endContract),
  extensions: [pgvector],
});

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'user',
        column: col('plan', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dataTransform(this.endContract, 'backfill-user-plan', {
        invariantId: 'user-plan-filled',
        backfillsColumn: { schema: 'public', table: 'user', column: 'plan' },
        check: () => db.public.user.select('id').where((f, fns) => fns.eq(f.plan, null)).limit(1),
        run: () => db.public.user.update({ plan: 'free' }).where((f, fns) => fns.eq(f.plan, null)),
      }),
      this.setNotNull({ schema: 'public', table: 'user', column: 'plan' }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
