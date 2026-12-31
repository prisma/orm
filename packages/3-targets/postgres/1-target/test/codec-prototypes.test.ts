import { expect, it } from 'vitest';
import { PgTimestampDateCodec, PgTimestamptzDateCodec } from '../src/core/date-codecs';
import { PgIntervalStringCodec } from '../src/core/interval-string-codec';

it.each([
  [PgTimestamptzDateCodec, '2026-01-02 03:04:05+00', new Date('2026-01-02T03:04:05Z')],
  [PgTimestampDateCodec, '2026-01-02 03:04:05', new Date('2026-01-02T03:04:05Z')],
  [PgIntervalStringCodec, '01:02:03', 'PT1H2M3S'],
] as const)(
  '%o has a fromWire on its prototype that works before anybody made a codec',
  async (codecClass, wire, value) => {
    const fromWire = codecClass.prototype.fromWire as (
      wire: string,
      ctx: object,
    ) => Promise<unknown>;

    expect(await fromWire(wire, {})).toEqual(value);
  },
);
