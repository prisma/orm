import { MongoError, MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  provesNothingStored,
  rolledBackByStatementError,
  transactionUnsupportedError,
} from '../src/core/transaction-errors';

function errorWithLabels(...labels: string[]): MongoError {
  const error = new MongoError('commit failed');
  for (const label of labels) error.addErrorLabel(label);
  return error;
}

describe('provesNothingStored', () => {
  it.each([
    [true, ['TransientTransactionError']],
    [false, ['UnknownTransactionCommitResult']],
    [false, ['TransientTransactionError', 'UnknownTransactionCommitResult']],
    [false, []],
  ])('is %s for an error labelled %j', (gone, labels) => {
    expect(provesNothingStored(errorWithLabels(...labels))).toBe(gone);
  });
});

describe('rolledBackByStatementError', () => {
  it('names the failure first, and says that an inner transaction does not save the rest', () => {
    const cause = new MongoError('no such stage');
    expect(rolledBackByStatementError(cause)).toMatchObject({
      code: 'DRIVER.TRANSACTION_ROLLED_BACK',
      message:
        'A statement in this MongoDB transaction failed: no such stage. The whole transaction was rolled back, and nothing it wrote was stored. MongoDB cannot undo a part of a transaction, so catching the error does not save the rest, and neither does an inner transaction. Run work that may fail on its own after the outermost transaction.',
      fix: 'Run work that may fail on its own after the outermost transaction.',
      cause,
    });
  });

  it('advises an upsert only for a duplicate key', () => {
    const duplicate = new MongoServerError({ message: 'E11000 duplicate key error', code: 11000 });
    expect(rolledBackByStatementError(duplicate).fix).toContain('use an upsert');
    expect(rolledBackByStatementError(new MongoError('other')).fix).not.toContain('upsert');
  });

  it('advises to run the transaction again only when MongoDB says that this can help', () => {
    const conflict = errorWithLabels('TransientTransactionError');
    expect(rolledBackByStatementError(conflict).fix).toContain(
      'Run the outermost transaction again',
    );
    expect(rolledBackByStatementError(errorWithLabels()).fix).not.toContain('again');
  });

  it('warns of statements outside the transaction when MongoDB had ended it', () => {
    const gone = new MongoServerError({ message: 'Transaction 1 has been aborted', code: 251 });
    gone.addErrorLabel('TransientTransactionError');
    expect(rolledBackByStatementError(gone).fix).toContain('statements outside the transaction');
  });

  it('gives the advice for a standalone server when that was the failure', () => {
    const cause = transactionUnsupportedError(new Error('standalone'));
    const error = rolledBackByStatementError(cause);
    expect(error).toMatchObject({
      message: expect.stringContaining('this server is standalone'),
      fix: cause.fix,
      cause,
    });
    expect(error.message).not.toContain('upsert');
  });
});
