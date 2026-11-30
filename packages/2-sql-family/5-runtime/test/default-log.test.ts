import type { RuntimeLog } from '@internal/framework-components/runtime';
import type { SignatureReadResult } from '@internal/sql-relational-core/ast';
import { structuredError } from '@internal/utils/structured-error';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { buildRuntime, createPlan, signatureRecord } from './signature-verification-fixture';

const consoleMethods = ['debug', 'info', 'warn', 'error'] as const;
type ConsoleMethod = (typeof consoleMethods)[number];

let spies: Record<ConsoleMethod, ReturnType<typeof vi.spyOn>>;

beforeEach(() => {
  spies = {
    debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

function consoleCalls(): Record<ConsoleMethod, unknown[][]> {
  return {
    debug: spies.debug.mock.calls,
    info: spies.info.mock.calls,
    warn: spies.warn.mock.calls,
    error: spies.error.mock.calls,
  };
}

const silent: RuntimeLog = { info() {}, warn() {}, error() {} };

const signatureResults: ReadonlyArray<readonly [string, SignatureReadResult, string]> = [
  [
    'a signature for another contract',
    { kind: 'present', record: signatureRecord({ storageHash: 'stale' }) },
    'CONTRACT.SIGNATURE_MISMATCH',
  ],
  ['a missing signature', { kind: 'absent' }, 'CONTRACT.SIGNATURE_MISSING'],
];

function failingFinalizer(): SqlMiddleware {
  return {
    name: 'failing-finalizer',
    familyId: 'sql',
    async activityFinalized() {
      throw new Error('finalizer failed');
    },
  };
}

function logsAtEveryLevel(): SqlMiddleware {
  return {
    name: 'logs-at-every-level',
    familyId: 'sql',
    async beforeEncode(_plan, ctx) {
      ctx.log.debug?.({ event: 'test.debug' });
      ctx.log.info({ event: 'test.info' });
    },
  };
}

describe('a runtime given no log', () => {
  it.each(signatureResults)(
    'warns of %s on console.warn once',
    async (_name, signatureResult, code) => {
      const runtime = buildRuntime({ signatureResult });

      await runtime.query(createPlan()).toArray();
      await runtime.query(createPlan()).toArray();

      expect(consoleCalls()).toEqual({
        debug: [],
        info: [],
        warn: [[expect.objectContaining({ code, scope: 'signature-verification' })]],
        error: [],
      });
    },
  );

  it('warns of a signature it cannot read on console.warn once', async () => {
    const readSignatureSpy = vi
      .fn()
      .mockRejectedValue(
        structuredError(
          'CONTRACT.SIGNATURE_READ_FAILED',
          'Database error while reading contract signature',
        ),
      );
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, readSignatureSpy });

    await runtime.query(createPlan()).toArray();

    expect(spies.warn.mock.calls).toEqual([
      [expect.objectContaining({ code: 'CONTRACT.SIGNATURE_READ_FAILED' })],
    ]);
  });

  it('reports an error a middleware hook throws on console.error', async () => {
    const runtime = buildRuntime({
      signatureResult: { kind: 'present', record: signatureRecord() },
      middleware: [failingFinalizer()],
    });

    await runtime.query(createPlan()).toArray();

    expect(spies.error.mock.calls).toEqual([
      [
        expect.objectContaining({
          event: 'middleware.activityFinalized.error',
          middleware: 'failing-finalizer',
        }),
      ],
    ]);
  });

  it('writes a middleware info event to console.info and drops its debug event', async () => {
    const runtime = buildRuntime({
      signatureResult: { kind: 'present', record: signatureRecord() },
      middleware: [logsAtEveryLevel()],
    });

    await runtime.query(createPlan()).toArray();

    expect(consoleCalls()).toEqual({
      debug: [],
      info: [[{ event: 'test.info' }]],
      warn: [],
      error: [],
    });
  });
});

describe('a runtime given a silent log', () => {
  it('writes nothing to the console', async () => {
    const runtime = buildRuntime({
      signatureResult: { kind: 'absent' },
      log: silent,
      middleware: [failingFinalizer(), logsAtEveryLevel()],
    });

    await runtime.query(createPlan()).toArray();

    expect(consoleCalls()).toEqual({ debug: [], info: [], warn: [], error: [] });
  });
});

class RecordingLog {
  readonly warnings: unknown[] = [];
  info(): void {}
  warn(event: unknown): void {
    this.warnings.push(event);
  }
  error(): void {}
}

describe('a runtime given a log', () => {
  it('calls its methods with the log as this', async () => {
    const log = new RecordingLog();
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log });

    await runtime.query(createPlan()).toArray();

    expect(log.warnings).toEqual([expect.objectContaining({ code: 'CONTRACT.SIGNATURE_MISSING' })]);
  });

  it('looks each method up when it logs', async () => {
    const log: RuntimeLog = { info() {}, warn() {}, error() {} };
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log });
    const replacement = vi.fn();
    log.warn = replacement;

    await runtime.query(createPlan()).toArray();

    expect(replacement.mock.calls).toEqual([
      [expect.objectContaining({ code: 'CONTRACT.SIGNATURE_MISSING' })],
    ]);
  });
});
