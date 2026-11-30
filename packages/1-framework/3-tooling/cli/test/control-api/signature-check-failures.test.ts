import { describe, expect, it } from 'vitest';
import { mapSignatureCheckFailures } from '../../src/control-api/operations/signature-check-failures';

describe('mapSignatureCheckFailures for a marker check result a later release adds', () => {
  it('treats a result its own release cannot produce as a bug', () => {
    expect(() =>
      mapSignatureCheckFailures(
        'app',
        { perSpace: new Map([['app', { kind: '%future added value' }]]), orphanSignatures: [] },
        'migrations',
        undefined,
      ),
    ).toThrow('The marker check gave a result of kind "%future added value".');
  });
});
