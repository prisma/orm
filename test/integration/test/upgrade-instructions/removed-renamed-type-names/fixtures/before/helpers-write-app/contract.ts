import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const overwritten = defineContract({}, (helpers) => {
  helpers.type.SmallInt = () => 1;
  return { value: helpers.type.SmallInt() };
});

export const overwrittenMember = defineContract({}, ({ type }) => {
  type['Real'] = () => 1;
  return { value: type.Real() };
});

export const readFromWritten = defineContract({}, (helpers) => {
  const { type } = helpers;
  Object.assign(helpers.type, {});
  return { value: type.VarChar(3) };
});
