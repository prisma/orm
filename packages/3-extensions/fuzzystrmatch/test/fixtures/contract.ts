import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
  sql,
} from '@internal/postgres/contract-builder';
import fuzzystrmatch from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
  readonly codeIndex?: boolean;
}

export const personContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { fuzzystrmatch },
      entities: options.extension ? [extension('fuzzystrmatch')] : [],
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
            options.codeIndex === true
              ? [
                  constraints.index({
                    expression: sql`dmetaphone("name")`,
                    name: 'person_name_dmetaphone',
                  }),
                ]
              : [],
        })),
      },
    }),
  );

export const contract = personContract({ extension: true });
export type Contract = typeof contract;
