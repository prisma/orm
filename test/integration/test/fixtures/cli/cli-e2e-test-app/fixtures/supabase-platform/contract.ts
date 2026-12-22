import { textColumn } from '@internal/adapter-postgres/column-types';
import { AuthUser } from '@internal/extension-supabase/contract';
import supabasePack from '@internal/extension-supabase/pack';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
  rel,
} from '@internal/postgres/contract-builder';

const uuid = { codecId: 'pg/uuid@1', dataType: 'pg/uuid', nullable: false } as const;

const Profile = model('Profile', {
  fields: {
    id: field.column(uuid).id(),
    userId: field.column(uuid).unique(),
    username: field.column(textColumn),
  },
  relations: { user: rel.belongsTo(AuthUser, { from: 'userId', to: 'id' }) },
}).sql(({ cols, constraints }) => ({
  table: 'profile',
  foreignKeys: [constraints.foreignKey(cols.userId, AuthUser.refs.id, { onDelete: 'cascade' })],
}));

export const contract = defineContract({
  requiredCapabilities: [...postgres18, ...postgresDriver],
  extensions: { supabase: supabasePack },
  models: { Profile },
});
