#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/5a49991727457efb357845754c782addd41c841c8be9b51cae3d7b0ed52feec9/contract';
import endContract from '../../snapshots/5a49991727457efb357845754c782addd41c841c8be9b51cae3d7b0ed52feec9/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/bc9c00713ffb8e105d0d78dd2a4caaa5cc276d4f07aba0166e1d4893d51bf91f/contract';
import startContract from '../../snapshots/bc9c00713ffb8e105d0d78dd2a4caaa5cc276d4f07aba0166e1d4893d51bf91f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import pgvector from '@prisma/orm-extension-pgvector/runtime';
import audit from '../../../extension/runtime.ts';

const { sql: db } = postgres({
  contract: contractFromJson<End>(endContract),
  extensions: [pgvector, audit],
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
