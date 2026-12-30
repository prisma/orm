import { textColumn } from '@internal/adapter-sqlite/column-types';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver,
} from '@internal/sqlite/contract-builder';

const User = model('User', {
  fields: {
    id: field.column(textColumn).id(),
  },
}).sql({ table: 'User' });

export const contract = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  models: { User },
});
