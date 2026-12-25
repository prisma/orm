import { isInt32 } from './bits';
import { base64Of } from './bytes';
import { usualDecimal128Text } from './decimal128-form';
import {
  checkExtendedJson,
  dateForm,
  doubleForm,
  extendedJsonKeyOf,
  isInt64,
  longForm,
} from './extended-json-form';

function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

function integerOf(value: unknown): bigint | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : undefined;
  return typeof value === 'string' && /^[+-]?\d+$/.test(value)
    ? BigInt(value.replace(/^\+/, ''))
    : undefined;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const number = Number(value);
  return Number.isNaN(number) && value !== 'NaN' ? undefined : number;
}

function dateOf(value: unknown): Date | undefined {
  const milliseconds = integerOf(typeof value === 'string' ? undefined : value);
  const written = milliseconds ?? integerOf(member(value, '$numberLong'));
  if (written !== undefined) return new Date(Number(written));
  // Text with a time and no zone is another instant on another machine.
  const namesAnInstant =
    typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:T.*(?:Z|[+-]\d\d:?\d\d))?$/i.test(value);
  return namesAnInstant ? new Date(value) : undefined;
}

function binaryOf(base64: unknown, subType: unknown): object | undefined {
  const type = typeof subType === 'number' ? subType.toString(16) : subType;
  if (typeof base64 !== 'string' || typeof type !== 'string') return undefined;
  try {
    return {
      $binary: { base64: btoa(atob(base64)), subType: type.toLowerCase().padStart(2, '0') },
    };
  } catch {
    return undefined;
  }
}

function uuidOf(value: unknown): object | undefined {
  if (typeof value !== 'string' || !/^[\da-f]{8}(?:-?[\da-f]{4}){3}-?[\da-f]{12}$/i.test(value)) {
    return undefined;
  }
  const pairs = value.replaceAll('-', '').match(/../g) ?? [];
  const bytes = Uint8Array.from(pairs, (pair) => Number.parseInt(pair, 16));
  return { $binary: { base64: base64Of(bytes), subType: '04' } };
}

function readLeniently(document: object, key: string): unknown {
  const value: unknown = Reflect.get(document, key);
  switch (key) {
    case '$oid':
      return typeof value === 'string' ? { $oid: value.toLowerCase() } : undefined;
    case '$date': {
      const date = dateOf(value);
      return date === undefined || Number.isNaN(date.getTime()) ? undefined : dateForm(date);
    }
    case '$numberInt': {
      const integer = Number(integerOf(value));
      return isInt32(integer) ? integer : undefined;
    }
    case '$numberLong': {
      const integer = integerOf(value);
      return integer !== undefined && isInt64(integer) ? longForm(integer) : undefined;
    }
    case '$numberDouble': {
      const number = numberOf(value);
      return number === undefined ? undefined : doubleForm(number);
    }
    case '$numberDecimal': {
      const text = textOf(value);
      return text === undefined ? undefined : { $numberDecimal: usualDecimal128Text(text) };
    }
    case '$binary':
      return typeof value === 'string'
        ? binaryOf(value, Reflect.get(document, '$type'))
        : binaryOf(member(value, 'base64'), member(value, 'subType'));
    case '$uuid':
      return uuidOf(value);
    case '$timestamp':
      return {
        $timestamp: { t: numberOf(member(value, 't')), i: numberOf(member(value, 'i')) },
      };
    case '$regularExpression': {
      const options = textOf(member(value, 'options') ?? '');
      return options === undefined
        ? undefined
        : {
            $regularExpression: {
              pattern: member(value, 'pattern'),
              options: [...options].sort().join(''),
            },
          };
    }
    case '$minKey':
    case '$maxKey':
      return { [key]: 1 };
    default:
      return undefined;
  }
}

/**
 * The form `toExtendedJson` writes for the value that `document`, which has a key of Extended JSON, spells in another way: `{ "$numberInt": "5" }` gives `5`. It gives `undefined` when the document names no value for certain.
 */
export function rightExtendedJson(document: object): unknown {
  const key = extendedJsonKeyOf(document);
  if (key === undefined) return undefined;
  const isLegacyBinary =
    key === '$binary' && Object.keys(document).sort().join() === '$binary,$type';
  if (Object.keys(document).length !== 1 && !isLegacyBinary) return undefined;
  const right = readLeniently(document, key);
  return right !== undefined && checkExtendedJson(right).ok ? right : undefined;
}

const EXAMPLES: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['$oid', { $oid: '64b000000000000000000001' }],
  ['$date', { $date: '2020-01-01T00:00:00Z' }],
  ['$numberInt', 5],
  ['$numberLong', { $numberLong: '5' }],
  ['$numberDouble', { $numberDouble: '5.0' }],
  ['$numberDecimal', { $numberDecimal: '1.50' }],
  ['$binary', { $binary: { base64: 'AQI=', subType: '00' } }],
  ['$timestamp', { $timestamp: { t: 1, i: 2 } }],
  ['$regularExpression', { $regularExpression: { pattern: '^a', options: 'i' } }],
  ['$code', { $code: 'f()' }],
  ['$symbol', { $symbol: 'a' }],
  ['$minKey', { $minKey: 1 }],
  ['$maxKey', { $maxKey: 1 }],
  ['$uuid', { $binary: { base64: 'ABEiM0RVZneImaq7zN3u/w==', subType: '04' } }],
]);

/** A value of the type that the Extended JSON key of `document` stands for, in the form `toExtendedJson` writes, to show that form. */
export function exampleExtendedJson(document: object): unknown {
  return EXAMPLES.get(extendedJsonKeyOf(document) ?? '');
}
