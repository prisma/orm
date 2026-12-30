import { describe, expect, it } from 'vitest';
import { mysqlAdapterCapabilities } from '../src/core/capabilities';
import runtimeAdapter from '../src/exports/runtime';

describe('the capabilities the MySQL adapter declares', () => {
  it('are none: the target declares what each database version provides, and the driver what its connection provides', () => {
    expect({ declared: mysqlAdapterCapabilities, runtime: runtimeAdapter.capabilities }).toEqual({
      declared: [],
      runtime: [],
    });
  });
});
