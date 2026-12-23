import {
  defineContract,
  extension,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import pgcrypto from '../../src/exports/pack';

interface Options {
  readonly extension: boolean;
}

export const accountContract = (options: Options) =>
  defineContract(
    {
      requiredCapabilities: [...postgres18, ...postgresDriver],
      extensions: { pgcrypto },
      entities: options.extension ? [extension('pgcrypto')] : [],
    },
    ({ field, model, type }) => ({
      models: {
        Account: model('Account', {
          fields: {
            id: field.column(type.Int()).id(),
            email: field.column(type.String()).unique(),
            passwordHash: field.column(type.String()).optional(),
            note: field.column(type.String()).optional(),
            secret: field.column(type.Bytes()).optional(),
            noteHmac: field.column(type.Bytes()).optional(),
            tokenHash: field.column(type.Bytes()).optional().unique(),
          },
        }).sql({ table: 'account' }),
      },
    }),
  );

export const contract = accountContract({ extension: true });
export type Contract = typeof contract;
