import { defineContract } from '@prisma/orm-postgres/contract-builder';

function factory({ field, type }) {
  return { visits: field.column(type.Int2()) };
}

const arrowFactory = ({ field, type: t }) => ({ ratio: field.column(t.Float4()) });

export const byName = defineContract({}, factory);
export const byConstName = defineContract({}, arrowFactory);

export const rebound = defineContract({}, (helpers) => {
  let mutable = helpers.type;
  if (Math.random() > 2) mutable = { SmallInt: () => 0 };
  const { type } = helpers;
  return {
    kept: mutable.SmallInt(),
    code: type['Varchar'](3),
    label: type.sql['Varchar'](12),
    flags: helpers['type'].Varbit(8),
  };
});
