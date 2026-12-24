import { MongoError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  isTransactionGone,
  statementFailedError,
  transactionUnsupportedError,
} from '../src/core/transaction-errors';

function errorWithLabels(...labels: string[]): MongoError {
  const error = new MongoError('commit failed');
  for (const label of labels) error.addErrorLabel(label);
  return error;
}

describe('isTransactionGone', () => {
  it.each([
    [true, ['TransientTransactionError']],
    [false, ['UnknownTransactionCommitResult']],
    [false, ['TransientTransactionError', 'UnknownTransactionCommitResult']],
    [false, []],
  ])('is %s for an error labelled %j', (gone, labels) => {
    expect(isTransactionGone(errorWithLabels(...labels))).toBe(gone);
  });
});

describe('statementFailedError', () => {
  it('names the error of the failed statement', () => {
    const cause = new MongoError('E11000 duplicate key error');
    expect(statementFailedError(cause)).toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      message: expect.stringMatching(/use an upsert.*error: E11000 duplicate key error$/),
      cause,
    });
  });

  it('gives the advice for a standalone server when that was the failure', () => {
    const cause = transactionUnsupportedError(new Error('standalone'));
    const error = statementFailedError(cause);
    expect(error).toMatchObject({
      message: expect.stringContaining('this server is standalone'),
      fix: cause.fix,
      cause,
    });
    expect(error.message).not.toContain('upsert');
  });
});
