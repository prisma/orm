import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import fuzzystrmatch from '../../src/exports/pack';

export const personContract = (options: { readonly extension: boolean }) =>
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
        }).sql({ table: 'person' }),
      },
    }),
  );

export const contract = personContract({ extension: true });
export type Contract = typeof contract;
