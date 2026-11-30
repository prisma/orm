import { describe, expect, it } from 'vitest';
import { mapMarkerCheckFailures } from '../../src/control-api/operations/marker-check-failures';

describe('mapMarkerCheckFailures for a marker check result a later release adds', () => {
  it('treats a result its own release cannot produce as a bug', () => {
    expect(() =>
      mapMarkerCheckFailures(
        'app',
        { perSpace: new Map([['app', { kind: '%future added value' }]]), orphanMarkers: [] },
        'migrations',
        undefined,
      ),
    ).toThrow('The marker check gave a result of kind "%future added value".');
  });
});
