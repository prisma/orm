import { blindCast } from '@internal/utils/casts';
import { ok, type Result } from '@internal/utils/result';
import { Binary, Code, type Document, Double, EJSON, UUID } from 'bson';
import { bytesOfBase64 } from './bytes';
import { checkExtendedJson, extendedJsonKeyOf, numberForm } from './extended-json-form';
import type { ExtendedJsonRefusal } from './extended-json-refusal';

const SUBTYPE_UUID = 4;

type BinaryForm = { readonly base64: string; readonly subType: string };

function readBinary({ base64, subType }: BinaryForm): Binary {
  const bytes = bytesOfBase64(base64) ?? new Uint8Array();
  const type = Number.parseInt(subType, 16);
  return type === SUBTYPE_UUID && bytes.length === 16 ? new UUID(bytes) : new Binary(bytes, type);
}

function readLeaf(json: object, key: string): unknown {
  if (key === '$binary') {
    return readBinary(
      blindCast<BinaryForm, 'the form is checked before a value is built'>(Reflect.get(json, key)),
    );
  }
  if (key === '$code') {
    const scope = Object.hasOwn(json, '$scope') ? read(Reflect.get(json, '$scope')) : null;
    return new Code(
      String(Reflect.get(json, '$code')),
      blindCast<Document | null, 'the form is checked before a value is built'>(scope),
    );
  }
  const value: unknown = EJSON.deserialize(
    blindCast<Document, 'an Extended JSON value is an object with one of its keys'>(json),
    { relaxed: false },
  );
  // `NaN`, the infinities and `-0` are read as JavaScript numbers, which the driver stores as the same double.
  return value instanceof Double && typeof numberForm(value.value) !== 'number'
    ? value.value
    : value;
}

function read(json: unknown): unknown {
  if (typeof json !== 'object' || json === null) return json;
  if (Array.isArray(json)) return json.map(read);
  const key = extendedJsonKeyOf(json);
  if (key !== undefined) return readLeaf(json, key);
  return Object.fromEntries(Object.entries(json).map(([name, entry]) => [name, read(entry)]));
}

/** Reads what `toExtendedJson` wrote, and refuses any other form: the `bson` library reads others, some of them wrongly (`{ "$numberInt": "abc" }` as 0). A regular expression is read as a `BSONRegExp`, since the driver drops JavaScript's `s` flag. */
export function fromExtendedJson(json: unknown): Result<unknown, ExtendedJsonRefusal> {
  const checked = checkExtendedJson(json);
  return checked.ok ? ok(read(json)) : checked;
}
