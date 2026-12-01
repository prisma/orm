import { BigDecimal as LibraryBigDecimal } from '@formatjs/bigdecimal';
import { pgNumericBigDecimalDescriptor } from '@internal/target-postgres/codecs';
import { expect, test } from 'vitest';
import { BigDecimal } from '../src/exports/runtime';
import { BigDecimal as ServerlessBigDecimal } from '../src/exports/serverless';

test('the runtime and serverless entries export the BigDecimal class a Decimal field reads and writes', async () => {
  const codec = pgNumericBigDecimalDescriptor.factory({})({ name: 'big-decimal-export' });
  const read = await codec.fromWire('12.5', {});

  expect({
    runtime: BigDecimal,
    serverless: ServerlessBigDecimal,
    readIsRuntimeBigDecimal: read instanceof BigDecimal,
    written: await codec.toWire(new BigDecimal('-0.000000000000000000000000000001'), {}),
  }).toEqual({
    runtime: LibraryBigDecimal,
    serverless: LibraryBigDecimal,
    readIsRuntimeBigDecimal: true,
    written: '-0.000000000000000000000000000001',
  });
});
