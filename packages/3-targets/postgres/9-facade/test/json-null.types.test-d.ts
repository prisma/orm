import { expectTypeOf, test } from 'vitest';
import postgres, { JsonNull, type JsonValue } from '../src/exports/runtime';
import { JsonNull as ServerlessJsonNull } from '../src/exports/serverless';
import { jsonNullContract } from './fixtures/json-null-contract';

const db = postgres({ contract: jsonNullContract });

test('an ordinary reusable input object retains the JSON-null value type', () => {
  const data = { id: 1, required: JsonNull, payload: JsonNull, items: [] };
  db.orm.public.JsonNullProbe.create(data);
  db.orm.public.JsonNullProbe.where({ id: 1 }).update({ required: data.required });
});

test('validated data with recursive optional object members is accepted by native writes', () => {
  const payload: {
    readonly label?: string | undefined;
    readonly nested?:
      | {
          readonly items: readonly { readonly count?: number | undefined; readonly empty: null }[];
        }
      | undefined;
  } = { label: undefined, nested: { items: [{ count: undefined, empty: null }] } };
  const created = db.orm.public.JsonNullProbe.create({ id: 1, required: payload, items: [] });
  db.orm.public.JsonNullProbe.where({ id: 1 }).update({ required: payload });
  db.orm.public.JsonNullProbe.createAndCount([{ id: 2, required: payload, items: [] }]);
  expectTypeOf<Awaited<typeof created>['required']>().toEqualTypeOf<JsonValue>();
});

test('JSON-null input works in non-null and nullable columns without leaking into output', () => {
  const created = db.orm.public.JsonNullProbe.create({
    id: 1,
    required: JsonNull,
    payload: JsonNull,
    plain: JsonNull,
    items: [JsonNull, null],
  });
  expectTypeOf<Awaited<typeof created>['required']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<Awaited<typeof created>['payload']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<Awaited<typeof created>['plain']>().toEqualTypeOf<JsonValue>();
  expectTypeOf(ServerlessJsonNull).toEqualTypeOf(JsonNull);
  db.orm.public.JsonNullProbe.create({
    id: 2,
    required: {},
    payload: null,
    plain: null,
    items: [],
  });
  db.orm.public.JsonNullProbe.where({ id: 1 }).update({ required: JsonNull, payload: null });
  // @ts-expect-error -- JavaScript null writes SQL NULL, which this column does not accept.
  db.orm.public.JsonNullProbe.create({ id: 3, required: null, items: [] });
  // @ts-expect-error -- JSON null must be explicit for a non-null column on update too.
  db.orm.public.JsonNullProbe.where({ id: 1 }).update({ required: null });
});
