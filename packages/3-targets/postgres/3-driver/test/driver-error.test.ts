import { describe, expect, it } from 'vitest';
import { describeQueryTimeout, driverError, notConnectedError } from '../src/driver-error';
import { loggedAsCause, timedOut } from './sql-queryable-test-utils';

describe('driverError', () => {
  it('builds a plain error named RuntimeError with the fields of a driver error', () => {
    const error = driverError('DRIVER.ALREADY_CONNECTED', 'Already connected', {
      bindingKind: 'url',
    });

    expect({
      name: error.name,
      message: error.message,
      prototype: Object.getPrototypeOf(error),
      fields: Object.entries(error),
      nameIsEnumerable: Object.keys(error).includes('name'),
    }).toEqual({
      name: 'RuntimeError',
      message: 'Already connected',
      prototype: Error.prototype,
      fields: [
        ['code', 'DRIVER.ALREADY_CONNECTED'],
        ['category', 'DRIVER'],
        ['severity', 'error'],
        ['details', { bindingKind: 'url' }],
      ],
      nameIsEnumerable: false,
    });
  });

  it('leaves out what it is not given', () => {
    expect(Object.keys(driverError('DRIVER.NOT_CONNECTED', 'Not connected'))).toEqual([
      'code',
      'category',
      'severity',
    ]);
  });

  it('prints its next actions in full in the log of an error that wraps it', () => {
    const error = driverError('DRIVER.NOT_CONNECTED', 'Not connected', undefined, {
      nextActions: [{ kind: 'run-command', label: 'Check it', command: '{bin} db verify' }],
    });

    expect(loggedAsCause(error)).toContain("command: 'prisma db verify'");
  });
});

describe('notConnectedError', () => {
  it('prints its next actions in full in the log of an error that wraps it', () => {
    const error = notConnectedError('Not connected', 'It was lost.', [
      { kind: 'user-choice', label: 'Create a new client' },
    ]);

    expect(error).toMatchObject({ code: 'DRIVER.NOT_CONNECTED', why: 'It was lost.' });
    expect(loggedAsCause(error)).toContain("label: 'Create a new client'");
  });
});

describe('describeQueryTimeout', () => {
  it('adds to the error of pg, whose next actions a log then prints in full', () => {
    const error = new Error('Query read timeout');
    const { stack } = error;

    expect(describeQueryTimeout(error)).toBe(error);
    expect({ ...error, name: error.name, message: error.message }).toEqual(timedOut);
    expect(error.stack).toBe(stack);
    expect(loggedAsCause(error)).toContain("label: 'If the statement writes or commits");
  });
});
