import postgres from '@prisma/orm-postgres/runtime';
import type { mixed } from '../declared/mixed.js';

declare const contract: typeof mixed;

const db = postgres({ contract, url: 'postgres://localhost/app' });

const plan = db.sql.public.item
  .select('fromPgvector', (_f, fns) => fns.l2Distance([1, 0], [0, 1]))
  .select('fromPostgis', (_f, fns) =>
    fns.stDistance({ type: 'Point', coordinates: [0, 0] }, { type: 'Point', coordinates: [1, 1] }),
  )
  .build();

export const distances = async (): Promise<{ fromPgvector: number; fromPostgis: number | null }> =>
  db.query(plan).firstOrThrow();

db.sql.public.item.select('unknown', (_f, fns) =>
  // @ts-expect-error no pack has this operation, so the two above are read from the packs
  fns.operationNoPackHas(),
);
