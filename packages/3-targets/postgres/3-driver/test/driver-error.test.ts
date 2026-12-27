import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { driverError } from '../src/driver-error';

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
      firstStackLine: error.stack?.split('\n')[0],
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
      firstStackLine: 'Error: Already connected',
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

    expect(inspect(new Error('outer', { cause: error }))).toContain("command: 'prisma db verify'");
  });
});
