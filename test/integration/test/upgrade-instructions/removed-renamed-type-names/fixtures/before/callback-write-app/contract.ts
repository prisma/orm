import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const writesThroughAlias = defineContract({}, (helpers) => {
  const t = helpers.type;
  Object['freeze'](t);
  return { visits: helpers.type.SmallInt(), ratio: t.Real() };
});

export const freezesHelpers = defineContract({}, (helpers) => {
  Object.freeze(helpers);
  return { code: helpers.type.VarChar(3) };
});

export const reflectsOnType = defineContract({}, ({ type }) => {
  Reflect.set(type, 'VarBit', () => 1);
  return { flags: type.VarBit(8) };
});

export const untouched = defineContract({}, ({ type }) => ({ visits: type.SmallInt() }));

export const writesThroughConstAlias = defineContract({}, (helpers) => {
  const type = helpers.type;
  type.SmallInt = () => 1;
  return { visits: helpers.type.SmallInt() };
});

export const writesThroughDestructuredAlias = defineContract({}, (helpers) => {
  const { type } = helpers;
  type.SmallInt = () => 1;
  return { value: helpers.type.SmallInt() };
});
