import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const reassigned = defineContract({}, ({ type }) => {
  type = { SmallInt: () => 1 };
  return { value: type.SmallInt() };
});

export const reassignedByDestructuring = defineContract({}, (helpers) => {
  ({ helpers } = { helpers: { type: { Real: () => 1 } } });
  return { value: helpers.type.Real() };
});

export const unassignedLet = defineContract({}, (helpers) => {
  let t = helpers.type;
  return { value: t.SmallInt() };
});
