import { defineContract } from '@prisma/orm-postgres/contract-builder';

const custom = { SmallInt: () => 'custom' };
const options = { type: custom };
const message = 'type.SmallInt(';
// type.SmallInt() in a comment stays.
custom.SmallInt();

export const contract = defineContract({}, ({ field, type }) => ({
  options,
  message,
  code: field.column(type.VarChar(3)),
}));
