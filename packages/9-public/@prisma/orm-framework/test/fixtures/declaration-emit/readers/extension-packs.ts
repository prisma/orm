import postgres from '@prisma/orm-postgres/runtime';
import { contract } from '../declared/extension-packs.js';

const db = postgres({ contract, url: 'postgres://localhost/app' });

export const operations = db.sql.public.item.select((f, fns) => ({
  vector: fns.cosineDistance(f.embedding, [1, 2, 3]),
  geometry: fns.stDistance(f.place, f.place),
  trigram: fns.trgmSimilarity(f.label, 'word'),
  plain: fns.unaccent(f.name),
  edits: fns.fuzzyLevenshtein(f.name, 'word'),
  depth: fns.nlevel(f.path),
  dimensions: fns.cubeDim(f.point),
  hash: fns.pgcryptoCrypt(f.name, fns.pgcryptoGenSalt('bf')),
  keys: fns.hstoreKeys(f.attributes),
  // @ts-expect-error no pack has this operation, so the reads above are not of `any`
  missing: fns.noSuchOperation(f.name),
}));
