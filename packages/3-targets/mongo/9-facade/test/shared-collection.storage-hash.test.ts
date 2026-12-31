import type { ControlPolicy } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { defineContract, field, model, type } from '../src/exports/contract-builder';

const int = field.scalar(type.Int());
const text = field.scalar(type.String());
const dateTime = field.scalar(type.DateTime());
const date = field.scalar(type.Date());

const FIELDS = {
  intAsX: { value: int.mongo({ field: 'x' }) },
  textAsX: { value: text.mongo({ field: 'x' }) },
  textAsT: { value: text.mongo({ field: 't' }) },
  dateTimeAsX: { value: dateTime.mongo({ field: 'x' }) },
  dateAsX: { value: date.mongo({ field: 'x' }) },
} as const;

/** Each root model of the collection `items`, by name, with the field it stores beside `_id`. */
type RootModels = Readonly<Record<string, keyof typeof FIELDS>>;

function storageHashOf(rootModels: RootModels, controlPolicy: ControlPolicy): string {
  const models = Object.fromEntries(
    Object.entries(rootModels).map(([name, stores], position) => [
      name,
      model(name, {
        collection: 'items',
        ...(position === 0 ? { controlPolicy } : {}),
        fields: { _id: field.scalar(type.ObjectId()), ...FIELDS[stores] },
      }),
    ]),
  );
  return String(defineContract({ models }).storage.storageHash);
}

describe.each<ControlPolicy>(['managed', 'tolerated'])(
  'the storage hash of a %s collection of several root models',
  (controlPolicy) => {
    it.each<[string, RootModels, RootModels]>([
      [
        'one model takes a type that another already has',
        { A: 'intAsX', B: 'intAsX', C: 'textAsX' },
        { A: 'intAsX', B: 'textAsX', C: 'textAsX' },
      ],
      [
        'one model takes a stored name that another already has',
        { A: 'textAsX', B: 'textAsX', C: 'textAsT' },
        { A: 'textAsX', B: 'textAsT', C: 'textAsT' },
      ],
      ['two models exchange types', { A: 'intAsX', B: 'textAsX' }, { A: 'textAsX', B: 'intAsX' }],
      [
        'two models exchange types that MongoDB stores alike',
        { A: 'dateTimeAsX', B: 'dateAsX' },
        { A: 'dateAsX', B: 'dateTimeAsX' },
      ],
      [
        'two models exchange stored names',
        { A: 'textAsX', B: 'textAsT' },
        { A: 'textAsT', B: 'textAsX' },
      ],
      [
        'a rename changes the order of the names',
        { A: 'intAsX', B: 'textAsX' },
        { C: 'intAsX', B: 'textAsX' },
      ],
      [
        'a model that stores the same as another is added',
        { A: 'intAsX' },
        { A: 'intAsX', B: 'intAsX' },
      ],
      [
        'a model that stores the same as another is removed',
        { A: 'intAsX', B: 'intAsX', C: 'textAsX' },
        { A: 'intAsX', C: 'textAsX' },
      ],
    ])('changes when %s', (_label, before, after) => {
      expect(storageHashOf(after, controlPolicy)).not.toBe(storageHashOf(before, controlPolicy));
    });

    it.each<[string, RootModels, RootModels]>([
      [
        'a rename keeps the order of the names',
        { A: 'intAsX', C: 'textAsX' },
        { B: 'intAsX', C: 'textAsX' },
      ],
      [
        'two models trade places in the source',
        { A: 'intAsX', B: 'textAsX' },
        { B: 'textAsX', A: 'intAsX' },
      ],
      [
        'two models exchange types and a rename changes the order of the names, which is a known gap',
        { A: 'intAsX', B: 'textAsX' },
        { B: 'intAsX', C: 'textAsX' },
      ],
    ])('stays the same when %s', (_label, before, after) => {
      expect(storageHashOf(after, controlPolicy)).toBe(storageHashOf(before, controlPolicy));
    });
  },
);
