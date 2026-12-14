import { describe, expect, it } from 'vitest';
import { sqliteAdapterCapabilities } from '../src/core/capabilities';
import runtimeAdapter from '../src/exports/runtime';

describe('the capabilities the SQLite adapter declares', () => {
  it('are none: the target declares what each database version provides, and the driver what its connection provides', () => {
    expect({ declared: sqliteAdapterCapabilities, runtime: runtimeAdapter.capabilities }).toEqual({
      declared: [],
      runtime: [],
    });
  });
});
