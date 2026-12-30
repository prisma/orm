import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import unaccent from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly trigram?: boolean;
  readonly unaccentIndex?: boolean;
}

export const personContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { unaccent },
      entities: [
        ...(options.extension ? [extension('unaccent')] : []),
        ...(options.trigram === true ? [extension('pg_trgm')] : []),
      ],
    },
    ({ field, model, type }) => ({
      models: {
        Person: model('Person', {
          fields: {
            id: field.column(type.Int()).id(),
            name: field.column(type.String()),
            nickname: field.column(type.String()).optional(),
          },
        }).sql(({ constraints }) => ({
          table: 'person',
          indexes:
            options.unaccentIndex === true
              ? [
                  constraints.index({
                    expression: sql`immutable_unaccent("name") gin_trgm_ops`,
                    type: 'gin',
                    options: {},
                    name: 'person_name_unaccent',
                  }),
                ]
              : [],
        })),
      },
    }),
  );

export const contract = personContract({ extension: true });
export type Contract = typeof contract;
