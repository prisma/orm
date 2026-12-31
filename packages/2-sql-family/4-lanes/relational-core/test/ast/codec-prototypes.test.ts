import { expect, it } from 'vitest';
import {
  SqlCharCodec,
  SqlFloatCodec,
  SqlIntCodec,
  SqlRawCodec,
  SqlTextCodec,
  SqlVarcharCodec,
} from '../../src/exports/ast';

type Method = (value: unknown, ctx: object) => Promise<unknown>;

// This file makes no codec, because the first one would give its class the methods.
it.each([
  [SqlTextCodec, 'a'],
  [SqlCharCodec, 'a'],
  [SqlVarcharCodec, 'a'],
  [SqlIntCodec, 1],
  [SqlFloatCodec, 1.5],
  [SqlRawCodec, 'a'],
] as const)(
  '%o has fromWire and toWire on its prototype before there is a codec',
  async (codecClass, value) => {
    const { fromWire, toWire } = codecClass.prototype as { fromWire: Method; toWire: Method };

    expect([await fromWire(value, {}), await toWire(value, {})]).toEqual([value, value]);
  },
);
