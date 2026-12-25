import { defineContract, mariadb10_11, mariadbDriver } from '@internal/mariadb/contract-builder';
import mariadb from '@internal/mariadb/runtime';
import {
  describeOrmIncludesWithoutAKey,
  type KeylessModels,
} from '../suites/orm-includes-without-a-key';
import { mariadbLiveServer } from './server';

const contract = defineContract(
  { requiredCapabilities: [...mariadb10_11, ...mariadbDriver] },
  ({ field, model, rel, type }) => {
    const columns = {
      code: field.column(type.String()).optional(),
      at: field.column(type.DateTime()).optional(),
      day: field.column(type.Date()).optional(),
      amount: field.column(type.Decimal({ precision: 30, scale: 2 })).optional(),
      big: field.column(type.BigInt()).optional(),
      token: field.column(type.Bytes()).optional(),
      precise: field.column(type.DatetimeJsDate(6)).optional(),
      document: field.column(type.Json()).optional(),
    };
    const Ref = model('Ref', {
      fields: { id: field.column(type.Int()).id(), ...columns },
    }).sql({ table: 'ref' });
    const Entry = model('Entry', {
      fields: { n: field.column(type.Int()), ...columns },
      relations: {
        byCode: rel.hasMany(() => Ref, { by: 'code', localFields: 'code' }),
        byAt: rel.hasMany(() => Ref, { by: 'at', localFields: 'at' }),
        byDay: rel.hasMany(() => Ref, { by: 'day', localFields: 'day' }),
        byAmount: rel.hasMany(() => Ref, { by: 'amount', localFields: 'amount' }),
        byBig: rel.hasMany(() => Ref, { by: 'big', localFields: 'big' }),
        byToken: rel.hasMany(() => Ref, { by: 'token', localFields: 'token' }),
        byPrecise: rel.hasMany(() => Ref, { by: 'precise', localFields: 'precise' }),
        byDocument: rel.hasMany(() => Ref, { by: 'document', localFields: 'document' }),
      },
    }).sql({ table: 'entry' });
    return { models: { Ref, Entry } };
  },
);

describeOrmIncludesWithoutAKey(mariadbLiveServer, {
  'one query per relation': (url) => {
    const db = mariadb({ url, contract, verifyContractSignature: false });
    // The same models, declared for another target.
    return { orm: db.orm as unknown as KeylessModels, close: () => db.close() };
  },
});
