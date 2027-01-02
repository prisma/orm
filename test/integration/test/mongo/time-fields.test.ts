/**
 * The validators of `Time` and `Duration` on a real MongoDB: each accepts exactly the texts that a read of the field returns, and every text that the client encodes.
 */

import {
  defineContract,
  enumType,
  field,
  member,
  model,
  rel,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';
import mongo from '@internal/mongo/runtime';
import { mongoCodec, mongoCodecDescriptor } from '@internal/mongo-codec';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import { timeouts } from '@repo/test-utils';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { withMongod } from './setup';

const times = {
  time: field.scalar(type.Time()),
  temporal: field.scalar(type.TimeTemporal()),
  duration: field.scalar(type.Duration()),
};
const optional = {
  time: field.scalar(type.Time()).optional(),
  temporal: field.scalar(type.TimeTemporal()).optional(),
  duration: field.scalar(type.Duration()).optional(),
};
const Inner = valueObject('Inner', { fields: optional });
const Shift = enumType(
  'Shift',
  { codecId: 'mongo/time-string@1' } as const,
  member('Early', '06:00:00.000'),
  member('Late', '14:00:00.000'),
);
const Visit = model('Visit', {
  collection: 'visits',
  fields: { _id: field.scalar(type.ObjectId()), kind: field.scalar(type.String()) },
  relations: { part: rel.hasOne('Part') },
  discriminator: { field: 'kind', variants: { Booked: { value: 'booked' } } },
});
const Booked = model('Booked', { base: Visit, fields: optional });
const Part = model('Part', { owner: Visit, fields: optional });

const contract = defineContract({
  enums: { Shift },
  valueObjects: { Inner },
  models: {
    Visit,
    Booked,
    Part,
    Shop: model('Shop', {
      collection: 'shops',
      fields: { _id: field.scalar(type.ObjectId()), name: field.scalar(type.String()), ...times },
    }),
    Shared: model('Shared', {
      collection: 'shared',
      controlPolicy: 'tolerated',
      fields: { _id: field.scalar(type.ObjectId()), ...optional },
    }),
    Place: model('Place', {
      collection: 'places',
      fields: {
        _id: field.scalar(type.ObjectId()),
        ...optional,
        timeList: field.scalar(type.Time()).many().optional(),
        temporalList: field.scalar(type.TimeTemporal()).many().optional(),
        durationList: field.scalar(type.Duration()).many().optional(),
        timeGaps: field.scalar(type.Time()).many({ elementsNullable: true }).optional(),
        temporalGaps: field.scalar(type.TimeTemporal()).many({ elementsNullable: true }).optional(),
        durationGaps: field.scalar(type.Duration()).many({ elementsNullable: true }).optional(),
        inner: field.valueObject(Inner).optional(),
      },
    }),
    Rota: model('Rota', {
      collection: 'rotas',
      fields: {
        _id: field.scalar(type.ObjectId()),
        shift: field.namedType(Shift),
        shifts: field.namedType(Shift).many(),
      },
    }),
  },
});

const airportType = mongoDataType('airport/code', {
  read: (json) => json,
  bsonTypes: ['string'],
  textForm: { pattern: '^[A-Z]{3}$(?!\\n)', example: 'PRG' },
});
const airportCodec = mongoCodec({
  typeId: 'airport/code@1',
  dataType: airportType,
  toWire: (value: string) => value,
  fromWire: (wire: string) => wire,
  fromDataTypeValue: (value) => String(value.value),
});
const airportPack = {
  kind: 'extension',
  id: 'airport',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  dataTypes: [airportType],
  authoring: {
    type: {
      airport: { Code: { kind: 'typeConstructor', output: { codecId: 'airport/code@1' } } },
    },
  },
  types: {
    codecTypes: {
      codecDescriptors: [mongoCodecDescriptor(airportCodec, { traits: ['equality'] })],
    },
  },
} as const;
const airportContract = defineContract(
  { extensions: { airport: airportPack } },
  ({ field: f, model: m, type: t }) => ({
    models: {
      Flight: m('Flight', {
        collection: 'flights',
        fields: { _id: f.scalar(t.ObjectId()), from: f.scalar(t.airport.Code()) },
      }),
    },
  }),
);

interface CollectionWithValidator {
  readonly validator?: {
    readonly jsonSchema: Record<string, unknown>;
    readonly validationLevel: string;
    readonly validationAction: string;
  };
}

async function createCollections(
  db: Db,
  collections: Record<string, CollectionWithValidator>,
): Promise<void> {
  for (const [name, { validator }] of Object.entries(collections)) {
    await db.createCollection(name, {
      ...(validator === undefined
        ? {}
        : {
            validator: { $jsonSchema: validator.jsonSchema },
            validationLevel: validator.validationLevel,
            validationAction: validator.validationAction,
          }),
    });
  }
}

const collectionsOf = (of: typeof contract) =>
  of.storage.namespaces['unbound']?.entries.collection ?? {};

const TIME_FIELDS = ['time', 'temporal'] as const;
const DURATION_FIELDS = ['duration'] as const;
type FieldName = (typeof TIME_FIELDS)[number] | (typeof DURATION_FIELDS)[number];
const EVERY: readonly FieldName[] = [...TIME_FIELDS, ...DURATION_FIELDS];

/** Each stored text with the fields that take it. */
const FIELDS_TAKING_TEXT: readonly (readonly [string, readonly FieldName[]])[] = [
  ['09:30:00.000', TIME_FIELDS],
  ['00:00:00.000', TIME_FIELDS],
  ['23:59:59.999', TIME_FIELDS],
  ['09:30', []],
  ['09:30:00', []],
  ['09:30:00.0', []],
  ['09:30:00.0000', []],
  ['25:00:00.000', []],
  ['09:30:00.000\n', []],
  ['half past nine', []],
  ['', []],
  ['PT1H30M', DURATION_FIELDS],
  ['-P1W2D', DURATION_FIELDS],
  ['+P1Y2M3W4DT5H6M7.8S', DURATION_FIELDS],
  ['P1DT-2H', DURATION_FIELDS],
  ['90 minutes', []],
  ['P', []],
  ['PT', []],
  ['P1DT', []],
  ['PT1.5H', []],
  ['PT1H30M\n', []],
];

/** Gives `false` for a write that the validator refused, also if the client has wrapped the driver's error. */
function falseIfValidatorRefused(error: unknown): false {
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  if (code === 121) return false;
  if (cause === undefined) throw error;
  return falseIfValidatorRefused(cause);
}

describe('the validator of a Time and a Duration', () => {
  it(
    'accepts exactly what a read returns, which also holds without a validator, wherever the field is',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db, collectionsOf(contract));
        const { orm } = mongo({ contract, mongoClient: client, dbName });
        const accepted = (document: Record<string, unknown>, collection = 'places') =>
          db
            .collection(collection)
            .insertOne({ ...document })
            .then(() => true, falseIfValidatorRefused);
        const readable = async (
          collection: 'shared' | 'places',
          document: Record<string, unknown>,
          read: () => PromiseLike<unknown>,
        ) => {
          await db.collection(collection).deleteMany({});
          await db
            .collection(collection)
            .insertOne({ ...document }, { bypassDocumentValidation: true });
          return read().then(
            () => true,
            (error: unknown) => {
              if (
                !(
                  error instanceof Error &&
                  'code' in error &&
                  error.code === 'RUNTIME.DECODE_FAILED'
                )
              ) {
                throw error;
              }
              return false;
            },
          );
        };

        const found: Record<string, unknown> = {};
        for (const [text] of FIELDS_TAKING_TEXT) {
          const taken = async (takes: (each: FieldName) => Promise<boolean>) => {
            const fields: FieldName[] = [];
            for (const each of EVERY) if (await takes(each)) fields.push(each);
            return fields;
          };
          found[text] = [
            await taken((each) => accepted({ [each]: text })),
            await taken((each) => accepted({ [`${each}List`]: [text] })),
            await taken((each) => accepted({ [`${each}Gaps`]: [null, text] })),
            await taken((each) => accepted({ inner: { [each]: text } })),
            await taken((each) => accepted({ kind: 'booked', [each]: text }, 'visits')),
            await taken((each) => accepted({ kind: 'booked', part: { [each]: text } }, 'visits')),
            await taken((each) =>
              readable('shared', { [each]: text }, () => orm.shared.select(each).all()),
            ),
            await taken((each) =>
              readable('places', { [each]: text }, () => orm.places.select(each).all()),
            ),
            await taken((each) => {
              const list = `${each}List` as const;
              return readable('places', { [list]: [text] }, () => orm.places.select(list).all());
            }),
            await taken((each) =>
              readable('places', { inner: { [each]: text } }, () =>
                orm.places.select('inner').all(),
              ),
            ),
          ];
        }

        expect(found).toEqual(
          Object.fromEntries(
            FIELDS_TAKING_TEXT.map(([text, fields]) => [text, Array(10).fill(fields)]),
          ),
        );
        expect(await accepted({ time: null, temporal: null, duration: null })).toBe(true);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'accepts what the ORM client encodes, in any form that the application passes',
    () =>
      withMongod(async ({ client, dbName }) => {
        await createCollections(client.db(dbName), collectionsOf(contract));
        const { orm } = mongo({ contract, mongoClient: client, dbName });
        const at = (text: string) => Temporal.PlainTime.from(text);
        await orm.shops.create({
          name: 'a',
          time: '09:30',
          temporal: at('09:30'),
          duration: 'PT1H',
        });
        await orm.shops.where({ name: 'a' }).updateFirst({ time: '10:15:30.5', duration: '-P1W' });
        await orm.places.create({
          inner: { time: '09:30', temporal: null, duration: null },
          timeList: ['09:30'],
        });

        const read = orm.shops.select('name', 'time', 'duration');
        const shop = { name: 'a', time: '10:15:30.500', duration: '-P1W' };
        expect([
          await read.where({ time: '10:15:30.5' }).all(),
          await read.where({ temporal: at('09:30') }).all(),
          await orm.places
            .where({ timeList: ['09:30'] })
            .select('timeList', 'inner')
            .all(),
        ]).toEqual([
          [shop],
          [shop],
          [
            {
              timeList: ['09:30:00.000'],
              inner: { time: '09:30:00.000', temporal: null, duration: null },
            },
          ],
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'refuses another form where the client sends a value as given: in the query builder and in an embedded model',
    () =>
      withMongod(async ({ client, dbName }) => {
        await createCollections(client.db(dbName), collectionsOf(contract));
        const database = mongo({ contract, mongoClient: client, dbName });
        const runtime = await database.runtime();
        const inserted = (time: string) =>
          runtime
            .query(database.query.from('places').insertOne({ time }))
            .toArray()
            .then(() => true, falseIfValidatorRefused);
        const embedded = (time: string) =>
          database.orm.visits
            .variant('booked')
            .create({ part: { time, temporal: null, duration: null } })
            .then(() => true, falseIfValidatorRefused);

        expect([
          await inserted('09:30'),
          await inserted('09:30:00.000'),
          await embedded('09:30'),
          await embedded('09:30:00.000'),
        ]).toEqual([false, true, false, true]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'lists the members of an enum, which refuses every other text',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(db, collectionsOf(contract));
        const accepted = (shift: string) =>
          db
            .collection('rotas')
            .insertOne({ shift, shifts: [shift] })
            .then(() => true, falseIfValidatorRefused);

        expect(collectionsOf(contract)['rotas']?.validator?.jsonSchema['properties']).toMatchObject(
          {
            shift: { bsonType: 'string', enum: ['06:00:00.000', '14:00:00.000'] },
          },
        );
        expect([
          await accepted('06:00:00.000'),
          await accepted('06:00'),
          await accepted('07:00:00.000'),
        ]).toEqual([true, false, false]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );

  it(
    'takes the form that the data type of an extension declares',
    () =>
      withMongod(async ({ client, dbName }) => {
        const db = client.db(dbName);
        await createCollections(
          db,
          airportContract.storage.namespaces['unbound']?.entries.collection ?? {},
        );
        const accepted = (from: string) =>
          db
            .collection('flights')
            .insertOne({ from })
            .then(() => true, falseIfValidatorRefused);

        expect([await accepted('PRG'), await accepted('prg'), await accepted('PRG\n')]).toEqual([
          true,
          false,
          false,
        ]);
      }),
    timeouts.spinUpMongoMemoryServer,
  );
});
