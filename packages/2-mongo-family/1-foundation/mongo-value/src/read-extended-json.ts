import { blindCast } from '@internal/utils/casts';
import { ok, type Result } from '@internal/utils/result';
import { bytesOfBase64 } from './bytes';
import { checkExtendedJson, extendedJsonKeyOf, numberForm } from './extended-json-form';
import type { ExtendedJsonRefusal } from './extended-json-refusal';

/** What `fromExtendedJson` needs of the `bson` library. Pass the whole library (`import * as bson from 'bson'`, or `BSON` of `mongodb`) and not single members, so that a later release can use another one. */
export interface BsonLibrary {
  readonly Binary: new (bytes: Uint8Array, subType: number) => object;
  readonly Code: new (code: string, scope: Record<string, unknown> | null) => object;
  readonly UUID: new (bytes: Uint8Array) => object;
  readonly EJSON: {
    deserialize(json: Record<string, unknown>, options: { readonly relaxed: false }): unknown;
  };
}

const SUBTYPE_UUID = 4;

type BinaryForm = { readonly base64: string; readonly subType: string };

function readBinary({ base64, subType }: BinaryForm, bson: BsonLibrary): object {
  const bytes = bytesOfBase64(base64) ?? new Uint8Array();
  const type = Number.parseInt(subType, 16);
  return type === SUBTYPE_UUID && bytes.length === 16
    ? new bson.UUID(bytes)
    : new bson.Binary(bytes, type);
}

function readLeaf(json: object, key: string, bson: BsonLibrary): unknown {
  const value: unknown = Reflect.get(json, key);
  switch (key) {
    case '$binary':
      return readBinary(
        blindCast<BinaryForm, 'the form is checked before a value is built'>(value),
        bson,
      );
    case '$code': {
      const scope = Object.hasOwn(json, '$scope') ? read(Reflect.get(json, '$scope'), bson) : null;
      return new bson.Code(
        String(value),
        blindCast<Record<string, unknown> | null, 'the form is checked before a value is built'>(
          scope,
        ),
      );
    }
    case '$numberDouble':
      // The driver stores `NaN`, the infinities and `-0` as the same double when they are JavaScript numbers.
      if (typeof numberForm(Number(value)) !== 'number') return Number(value);
  }
  return bson.EJSON.deserialize({ ...json }, { relaxed: false });
}

function read(json: unknown, bson: BsonLibrary): unknown {
  if (typeof json !== 'object' || json === null) return json;
  if (Array.isArray(json)) return json.map((entry) => read(entry, bson));
  const key = extendedJsonKeyOf(json);
  if (key !== undefined) return readLeaf(json, key, bson);
  return Object.fromEntries(Object.entries(json).map(([name, entry]) => [name, read(entry, bson)]));
}

/** Reads what `toExtendedJson` wrote, and refuses any other form: the `bson` library reads others, some of them wrongly (`{ "$numberInt": "abc" }` as 0). The caller passes the library that builds the values, so this package needs none. A regular expression is read as a `BSONRegExp`, since the driver drops JavaScript's `s` flag. */
export function fromExtendedJson(
  json: unknown,
  bson: BsonLibrary,
): Result<unknown, ExtendedJsonRefusal> {
  const checked = checkExtendedJson(json);
  return checked.ok ? ok(read(json, bson)) : checked;
}
