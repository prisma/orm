import { postgres18, postgresDriver } from '@internal/postgres/config';
import {
  buildSqlContractFromDefinition,
  nativeEnum,
  pg,
} from '@internal/postgres/contract-builder';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { postgresTypeLookups } from '../postgres-type-lookups';

/** The codec of each column type these tests use; `state` is a native enum in the schema of the view. */
const codecs = {
  int4: 'pg/int4@1',
  int8: 'pg/int8@1',
  text: 'pg/text@1',
} as const;

type Columns = Readonly<Record<string, keyof typeof codecs | 'state'>>;

export interface ContractSpec {
  /** Each table has an `id int4` key beside its columns. */
  readonly tables?: Readonly<Record<string, Columns>>;
  readonly views?: Readonly<Record<string, Columns>>;
  readonly observed?: readonly string[];
  /** Tables that Prisma doesn't manage, without a key: how 8.0 reads a view. */
  readonly unmanagedTables?: Readonly<Record<string, Columns>>;
  readonly unmanagedPolicy?: 'external' | 'observed';
  /** The schema of the views, when it isn't `public`. */
  readonly viewSchema?: string;
  readonly enumMembers?: readonly [string, ...string[]];
}

/** A contract whose models are read from the given tables and views. A Prisma schema can't declare a view yet, so the tests build one. */
export function contractWith(spec: ContractSpec) {
  const namespace = spec.viewSchema === undefined ? {} : { namespaceId: spec.viewSchema };
  const state = nativeEnum('State', ...(spec.enumMembers ?? ['open', 'paid'])).map('state');
  const fields = (columns: Columns) =>
    Object.entries(columns).map(([column, type]) => ({
      fieldName: column,
      columnName: column,
      descriptor: type === 'state' ? pg.enum(state) : { codecId: codecs[type] },
      nullable: false,
    }));
  const modelName = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  return buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target: postgresPack,
      requiredCapabilities: [...postgres18, ...postgresDriver],
      createNamespace: postgresCreateNamespace,
      models: [
        ...Object.entries(spec.tables ?? {}).map(([name, columns]) => ({
          modelName: modelName(name),
          tableName: name,
          fields: fields({ id: 'int4', ...columns }),
          id: { columns: ['id'] },
        })),
        ...Object.entries(spec.unmanagedTables ?? {}).map(([name, columns]) => ({
          modelName: modelName(name),
          tableName: name,
          fields: fields(columns),
          control: spec.unmanagedPolicy ?? 'observed',
        })),
      ],
      viewModels: Object.entries(spec.views ?? {}).map(([name, columns]) => ({
        modelName: modelName(name),
        viewName: name,
        ...namespace,
        ...(spec.observed?.includes(name) === true ? { control: 'observed' as const } : {}),
        fields: fields(columns),
      })),
    },
    postgresTypeLookups.codecLookup,
    postgresTypeLookups.dataTypeLookup,
  );
}
