import { defineContract } from '@prisma/orm-postgres/contract-builder';

function factory({ field, type }) {
  return { visits: field.column(type.SmallInt()) };
}

const arrowFactory = ({ field, type: t }) => ({ ratio: field.column(t.Real()) });

export const byName = defineContract({}, factory);
export const byConstName = defineContract({}, arrowFactory);

export const rebound = defineContract({}, (helpers) => {
  let mutable = helpers.type;
  if (Math.random() > 2) mutable = { SmallInt: () => 0 };
  const { type } = helpers;
  return {
    kept: mutable.SmallInt(),
    code: type['VarChar'](3),
    label: type.sql['String'](12),
    flags: helpers['type'].VarBit(8),
  };
});
