import { expectTypeOf } from 'vitest';
import {
  defineContract,
  field,
  model,
  sqlite3_38,
  sqliteDriver,
} from '../../src/exports/contract-builder';

type SoleNamespaceModels<
  T extends { domain: { namespaces: Record<string, { models: unknown }> } },
> = T['domain']['namespaces'][keyof T['domain']['namespaces']]['models'];

defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  // @ts-expect-error — capabilities are contributed by components, not authoring input
  capabilities: ['db.lateral'],
});

defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  // @ts-expect-error — SQLite has no namespaces
  namespaces: ['aux'],
});

defineContract(
  {
    requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
    // @ts-expect-error — SQLite has no namespaces
    namespaces: ['aux'],
  },
  () => ({}),
);

const result = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
expectTypeOf(result.target).toEqualTypeOf<'sqlite'>();
expectTypeOf(result.targetFamily).toEqualTypeOf<'sql'>();

const textColumn = {
  codecId: 'sql/char@1' as const,
  typeParams: {},
};
const withModel = defineContract({
  requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  models: {
    User: model('User', { fields: { id: field.column(textColumn).id() } }),
  },
});
expectTypeOf(withModel.target).toEqualTypeOf<'sqlite'>();
expectTypeOf<SoleNamespaceModels<typeof withModel>['User']>().not.toBeNever();

const withFactory = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ model: m, field: f, gen, type }) => ({
    models: {
      Post: m('Post', { fields: { id: f.column(type.sql.Char(36)).id().onCreate(gen.uuid()) } }),
    },
  }),
);
expectTypeOf(withFactory.target).toEqualTypeOf<'sqlite'>();
expectTypeOf<SoleNamespaceModels<typeof withFactory>['Post']>().not.toBeNever();
