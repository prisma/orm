import { MongoError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { isTransactionGone } from '../src/core/transaction-errors';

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
