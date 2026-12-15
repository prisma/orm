import type { ContractSignatureReadResult } from '@internal/sql-relational-core/ast';
import { describe, expect, it, vi } from 'vitest';
import { buildRuntime, createPlan, signatureRecord } from './signature-verification-fixture';

/**
 * Pins the per-result-kind branches of `verifyContractSignature` in `sql-runtime.ts`: absent signature
 * (warns CONTRACT.SIGNATURE_MISSING), missing table (warns CONTRACT.SIGNATURE_MISSING), storage-hash
 * mismatch (warns CONTRACT.SIGNATURE_MISMATCH), profile-hash mismatch (warns CONTRACT.SIGNATURE_MISMATCH),
 * matching signature (silent), verifyContractSignature: false (reader never called), and one-shot semantics
 * (at most one log per runtime lifetime).
 *
 * A signature that cannot be read, and a logger that throws, are covered by
 * `signature-read-failure.test.ts`; storage-hash mismatch ordering against middleware interceptors
 * by `signature-vs-intercept-ordering.test.ts`.
 */

describe('verifyContractSignature', () => {
  it('warns with CONTRACT.SIGNATURE_MISSING when the signature is absent', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({ signatureResult: { kind: 'absent' }, log });

    await runtime.execute(createPlan());

    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_MISSING',
        scope: 'contract-signature-verification',
        expected: {
          storageHash: 'test',
          profileHash: 'test-profile',
        },
        actual: null,
      }),
    );
  });

  it('warns with CONTRACT.SIGNATURE_MISSING when the signature table is missing', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({ signatureResult: { kind: 'no-table' }, log });

    await runtime.query(createPlan()).toArray();

    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_MISSING',
        scope: 'contract-signature-verification',
        actual: null,
      }),
    );
  });

  it('warns that an earlier release wrote the tables when the adapter finds them in that form', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({ signatureResult: { kind: 'earlier-contract' }, log });

    await runtime.query(createPlan()).toArray();

    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith({
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      scope: 'contract-signature-verification',
      expected: { storageHash: 'test', profileHash: 'test-profile' },
      actual: null,
      message:
        'The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma, so the contract the database matches cannot be read. Run the command the project already uses to change its database: `prisma db migrate` in a project that applies migrations, `prisma db update` in one that changes its database with `db update`, or `prisma db sign` in one that only signs it. Each brings the records Prisma keeps for itself up to date before it does its usual work.',
    });
  });

  it('emits no log when the signature record matches the contract', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: { kind: 'present', record: signatureRecord() },
      log,
    });

    await runtime.query(createPlan()).toArray();

    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns with CONTRACT.SIGNATURE_MISMATCH when the storage hash differs', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: {
        kind: 'present',
        record: signatureRecord({ storageHash: 'stale' }),
      },
      log,
    });

    await runtime.query(createPlan()).toArray();

    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_MISMATCH',
        scope: 'contract-signature-verification',
        expected: {
          storageHash: 'test',
          profileHash: 'test-profile',
        },
        actual: expect.objectContaining({ storageHash: 'stale' }),
      }),
    );
  });

  it('warns with CONTRACT.SIGNATURE_MISMATCH when the profile hash differs', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: {
        kind: 'present',
        record: signatureRecord({ profileHash: 'other-profile' }),
      },
      log,
    });

    await runtime.query(createPlan()).toArray();

    expect(log.warn).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'CONTRACT.SIGNATURE_MISMATCH',
        scope: 'contract-signature-verification',
        expected: expect.objectContaining({ profileHash: 'test-profile' }),
        actual: expect.objectContaining({ profileHash: 'other-profile' }),
      }),
    );
  });

  it('skips the signature reader entirely when verifyContractSignature is false', async () => {
    const readSignatureSpy = vi
      .fn()
      .mockResolvedValue({ kind: 'present', record: signatureRecord() });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: { kind: 'present', record: signatureRecord() },
      verifyContractSignature: false,
      log,
      readSignatureSpy,
    });

    await runtime.query(createPlan()).toArray();
    await runtime.query(createPlan()).toArray();

    expect(readSignatureSpy).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('emits at most one warning per runtime lifetime regardless of query count', async () => {
    const readSignatureSpy = vi.fn().mockResolvedValue({ kind: 'absent' });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: { kind: 'absent' },
      log,
      readSignatureSpy,
    });

    await runtime.query(createPlan()).toArray();
    await runtime.query(createPlan()).toArray();
    await runtime.query(createPlan()).toArray();

    expect(readSignatureSpy).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('single-flights the signature read under concurrent first queries', async () => {
    // Hold the signature read open until we have N concurrent query() calls
    // sitting at the verifyContractSignature gate. Without single-flight, each one would
    // call readSignature() and emit a log line independently.
    let releaseSignature: (result: ContractSignatureReadResult) => void = () => {};
    const signaturePromise = new Promise<ContractSignatureReadResult>((resolve) => {
      releaseSignature = resolve;
    });
    const readSignatureSpy = vi.fn().mockImplementation(() => signaturePromise);
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const runtime = buildRuntime({
      signatureResult: { kind: 'absent' },
      log,
      readSignatureSpy,
    });

    const inflight = [
      runtime.query(createPlan()).toArray(),
      runtime.query(createPlan()).toArray(),
      runtime.query(createPlan()).toArray(),
      runtime.query(createPlan()).toArray(),
    ];

    releaseSignature({ kind: 'absent' });
    await Promise.all(inflight);

    expect(readSignatureSpy).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});
