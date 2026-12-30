import { describe, expect, it } from 'vitest';
import { detectionPatterns } from '../guide-detections';

const FRAGMENT = 'upgrade-instructions/pending/mongo-uuid-and-binary-subtypes';

const matcher = (audience: 'app' | 'extension', id: string) => (content: string) =>
  detectionPatterns(`${FRAGMENT}/${audience}/instructions.md`, id).some((pattern) =>
    pattern.test(content),
  );

describe('the mongo-bytes-reads-plain-bytes-only detection', () => {
  it('matches a Bytes field in an application, and not a String', () => {
    const matches = matcher('app', 'mongo-bytes-reads-plain-bytes-only');
    expect([
      matches('  deviceId Bytes?'),
      matches('deviceId: field.scalar(type.Binary())'),
      matches('  deviceId String'),
    ]).toEqual([true, true, false]);
  });

  it('matches the codec in an extension, and not the new one', () => {
    const matches = matcher('extension', 'mongo-bytes-reads-plain-bytes-only');
    expect([
      matches("codecId: 'mongo/binary@1'"),
      matches('type.Bytes()'),
      matches("codecId: 'mongo/uuid@1'"),
    ]).toEqual([true, true, false]);
  });
});

describe.each(['app', 'extension'] as const)(
  'the %s mongo-raw-results-hold-binary detection',
  (audience) => {
    it('matches the option, and not another one', () => {
      const matches = matcher(audience, 'mongo-raw-results-hold-binary');
      expect([matches('{ promoteBuffers: true }'), matches('{ promoteLongs: true }')]).toEqual([
        true,
        false,
      ]);
    });
  },
);
