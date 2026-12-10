import { pgNumericBigNumberDescriptor } from '@internal/target-postgres/codecs';
import { BigNumber as SharedBigNumber } from '@internal/type-implementations/big-number';
import { expect, test } from 'vitest';
import { BigNumber } from '../src/exports/runtime';
import { BigNumber as ServerlessBigNumber } from '../src/exports/serverless';

test('the runtime and serverless entries export the BigNumber class the codecs check, from the shared module', async () => {
  const codec = pgNumericBigNumberDescriptor.factory({})({ name: 'big-number-export' });
  const read = await codec.fromWire('12.5', {});

  expect({
    runtime: BigNumber,
    serverless: ServerlessBigNumber,
    readIsRuntimeBigNumber: read instanceof BigNumber,
    written: await codec.toWire(new BigNumber('-0.000000000000000000000000000001'), {}),
  }).toEqual({
    runtime: SharedBigNumber,
    serverless: SharedBigNumber,
    readIsRuntimeBigNumber: true,
    written: '-0.000000000000000000000000000001',
  });
});
