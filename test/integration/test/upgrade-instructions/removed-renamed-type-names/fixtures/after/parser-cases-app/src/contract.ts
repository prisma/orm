import * as pg from '@prisma/orm-postgres/contract-builder';
import { type as typeHelpers } from '@prisma/orm-postgres/contract-builder';

const other = { type: { SmallInt: () => 'other' } };
const { type: custom } = other;
custom.SmallInt();
const quote = /'/;
const text = `a ${typeHelpers.Varbit(8)} b`;

export const contract = pg.defineContract({}, (helpers) => ({
  quote,
  text,
  visits: helpers.field.column(helpers.type.Int2()),
  label: helpers.field.column(helpers.type.sql.Varchar(12)),
  note: `type.Real( stays in template text ${helpers.type.Float4()}`,
}));

export const viaNamespace = pg.type.Int2();

export const rebound = pg.defineContract({}, (helpers) => {
  const { type } = helpers;
  const t = helpers.type;
  return { code: type.Varchar(3), ratio: t.Float4() };
});
