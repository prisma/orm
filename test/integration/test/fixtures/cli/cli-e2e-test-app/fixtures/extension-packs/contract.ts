import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import {
  defineContract,
  extension,
  field,
  model,
  postgres18,
  postgresDriver,
  unbound,
} from '@internal/postgres/contract-builder';

export const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  models: {
    User: model('User', {
      fields: {
        id: field.column(int4Column).id(),
        email: field.column(textColumn),
      },
    }).sql({ table: 'user' }),
  },
  entities: [extension('vector', { namespace: unbound })],
});
