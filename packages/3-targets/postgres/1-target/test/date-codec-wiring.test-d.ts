import { expectTypeOf, test } from 'vitest';
import type { CodecTypes } from '../src/exports/codec-types';
import { pgDateDateColumn, pgTimestamptzDateColumn } from '../src/exports/codecs';

test('Date codec participates in the public codec type map', () => {
  type Types = CodecTypes['pg/timestamptz-date@1'];
  expectTypeOf<Types>().not.toBeAny();
  expectTypeOf<Types['output']>().toEqualTypeOf<Date>();
  expectTypeOf<Types['input']>().toEqualTypeOf<Date>();
  const column = pgTimestamptzDateColumn({ precision: 3 });
  expectTypeOf(column.codecId).toEqualTypeOf<string>();
  const codec = column.codecFactory({ name: 'at' });
  expectTypeOf(codec).not.toBeAny();
  expectTypeOf(codec.id).toEqualTypeOf<'pg/timestamptz-date@1'>();
  expectTypeOf(codec.toWire).parameter(0).toEqualTypeOf<Date>();
  expectTypeOf(codec.fromWire).returns.resolves.toEqualTypeOf<Date>();
});

test('calendar Date codec has exact public input and output types', () => {
  type Types = CodecTypes['pg/date-date@1'];
  expectTypeOf<Types>().not.toBeAny();
  expectTypeOf<Types['input']>().toEqualTypeOf<Date>();
  expectTypeOf<Types['output']>().toEqualTypeOf<Date>();
  const codec = pgDateDateColumn().codecFactory({ name: 'day' });
  expectTypeOf(codec.id).toEqualTypeOf<'pg/date-date@1'>();
  expectTypeOf(codec.toWire).parameter(0).toEqualTypeOf<Date>();
  expectTypeOf(codec.fromWire).returns.resolves.toEqualTypeOf<Date>();
});
