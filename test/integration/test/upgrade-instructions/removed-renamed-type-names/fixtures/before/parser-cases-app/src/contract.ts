import * as pg from '@prisma/orm-postgres/contract-builder';
import { type as typeHelpers } from '@prisma/orm-postgres/contract-builder';

const other = { type: { SmallInt: () => 'other' } };
const { type: custom } = other;
custom.SmallInt();
const quote = /'/;
const text = `a ${typeHelpers.VarBit(8)} b`;

export const contract = pg.defineContract({}, (helpers) => ({
  quote,
  text,
  visits: helpers.field.column(helpers.type.SmallInt()),
  label: helpers.field.column(helpers.type.sql.String(12)),
  note: `type.Real( stays in template text ${helpers.type.Real()}`,
}));

export const viaNamespace = pg.type.SmallInt();

export const rebound = pg.defineContract({}, (helpers) => {
  const { type } = helpers;
  const t = helpers.type;
  return { code: type.VarChar(3), ratio: t.Real() };
});

export const shadowed = pg.defineContract({}, ({ field, type }) => {
  const useCustom = (type: { SmallInt: () => number }) => type.SmallInt();
  const inner = () => {
    const type = { Real: () => 1 };
    return type.Real();
  };
  try {
    inner();
  } catch (type) {
    type.VarChar();
  }
  for (const type of [{ VarBit: () => 0 }]) type.VarBit();
  return { useCustom, kept: field.column(type.SmallInt()) };
});
