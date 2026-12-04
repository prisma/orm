import { pgNumericBigDecimalDescriptor } from '@internal/target-postgres/codecs';
import { BigDecimal as SharedBigDecimal } from '@internal/type-implementations/big-decimal';
import { expect, test } from 'vitest';
import { BigDecimal } from '../src/exports/runtime';
import { BigDecimal as ServerlessBigDecimal } from '../src/exports/serverless';

test('the runtime and serverless entries export the BigDecimal class the codecs check, from the shared module', async () => {
  const codec = pgNumericBigDecimalDescriptor.factory({})({ name: 'big-decimal-export' });
  const read = await codec.fromWire('12.5', {});

  expect({
    runtime: BigDecimal,
    serverless: ServerlessBigDecimal,
    readIsRuntimeBigDecimal: read instanceof BigDecimal,
    written: await codec.toWire(new BigDecimal('-0.000000000000000000000000000001'), {}),
  }).toEqual({
    runtime: SharedBigDecimal,
    serverless: SharedBigDecimal,
    readIsRuntimeBigDecimal: true,
    written: '-0.000000000000000000000000000001',
  });
});
