import { runtimeError } from '@internal/framework-components/runtime';
import { describe, expect, it } from 'vitest';
import {
  addWriteAppliedToDecodeFailure,
  assertShapeCodecsRegistered,
  rememberWriteResultFromDriver,
  takeWriteResultFromDriver,
} from '../src/document-reads';
import type { MongoFieldShape } from '../src/result-shape';

const known = { kind: 'leaf', codecId: 'test/known@1', nullable: false } as const;
const unknown = { kind: 'leaf', codecId: 'test/unknown@1', nullable: true } as const;
const codecs = { get: () => undefined, has: (id: string) => id === 'test/known@1' };

function check(fields: Record<string, MongoFieldShape>): () => void {
  return () => assertShapeCodecsRegistered({ kind: 'document', fields }, codecs, 'posts');
}

describe('assertShapeCodecsRegistered', () => {
  it('accepts a shape whose codecs are all registered', () => {
    expect(check({ a: known, b: { kind: 'unknown' } })).not.toThrow();
  });

  it.each([
    ['of the document', { a: unknown }, 'posts', 'a'],
    [
      'of a list of embedded documents',
      {
        homes: {
          kind: 'array',
          nullable: true,
          element: { kind: 'document', nullable: false, fields: { a: unknown } },
        },
      },
      'posts',
      'homes.a',
    ],
    [
      'of an included document, in its own collection',
      { author: { kind: 'document', nullable: true, fields: { a: unknown }, collection: 'users' } },
      'users',
      'a',
    ],
  ] as const)('names a field %s whose codec is missing', (_where, fields, collection, path) => {
    expect(check(fields)).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.CODEC_DESCRIPTOR_MISSING',
        message: `No codec is registered for codecId 'test/unknown@1', which field ${path} in collection '${collection}' uses.`,
        nextActions: expect.arrayContaining([
          expect.objectContaining({ label: expect.stringContaining('pass it the extension') }),
          expect.objectContaining({
            label: expect.stringContaining(
              collection === 'users' ? 'leave the include out' : 'leave the field out',
            ),
          }),
        ]),
        details: { codecId: 'test/unknown@1', collection, path },
      }),
    );
  });
});

describe('addWriteAppliedToDecodeFailure', () => {
  it('says that the write was stored, and keeps the rest of the failure', () => {
    const cause = new Error('refused');
    const nextActions = [{ kind: 'edit-file', label: 'Do this' }];
    const failure = Object.assign(
      runtimeError('RUNTIME.DECODE_FAILED', 'Cannot read it.', { path: 'name' }),
      { cause, nextActions },
    );
    expect(addWriteAppliedToDecodeFailure(failure)).toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: 'Cannot read it. The write took effect, so do not repeat it.',
      details: { path: 'name', write: 'applied' },
      cause,
      nextActions,
    });
  });

  it.each([
    ['of another code', runtimeError('RUNTIME.ABORTED', 'Aborted')],
    ['of the driver', new Error('connection lost')],
  ])('returns an error %s as it is', (_which, error) => {
    expect(addWriteAppliedToDecodeFailure(error)).toBe(error);
  });
});

describe('takeWriteResultFromDriver', () => {
  it('knows the row that was remembered once, and no equal one', () => {
    const row = { modifiedCount: 1 };
    rememberWriteResultFromDriver(row);
    rememberWriteResultFromDriver(undefined);
    expect([{ ...row }, undefined, row, row].map(takeWriteResultFromDriver)).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });
});
