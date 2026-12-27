import { structuredError } from '@internal/utils/structured-error';
import { parse } from 'pg-connection-string';

export type PostgresPassword = string | (() => string | Promise<string>);

export function whatwgUrlOf(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    const withHost = url.replace(/^([^:/?#]+:\/\/[^/?#]*@)(\/|$|\?|#)/, '$1localhost$2');
    try {
      return new URL(withHost);
    } catch {
      return undefined;
    }
  }
}

function urlHasPassword(url: string): boolean {
  try {
    const { password } = parse(url);
    return typeof password === 'string' && password !== '';
  } catch {
    return false;
  }
}

function isPassword(value: unknown): value is PostgresPassword {
  return typeof value === 'string' || typeof value === 'function';
}

export function checkedPassword(input: {
  readonly url: string;
  readonly password: unknown;
  readonly extension: string;
  readonly name: string;
  readonly reason: string;
}): PostgresPassword | undefined {
  const { password, extension, name } = input;
  if (password === undefined) return undefined;
  if (!isPassword(password)) {
    const receivedType = password === null ? 'null' : typeof password;
    throw structuredError('RUNTIME.BINDING_INVALID', `The ${name} must be a string or a function`, {
      why: `The ${name} is ${receivedType === 'null' ? 'null' : `a ${receivedType}`}, and it must be a string, or a function that returns one or a promise of one.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass the password as a string, or as a function that returns it or a promise of it.',
        },
      ],
      meta: { extension, reason: input.reason, receivedType },
    });
  }
  if (urlHasPassword(input.url)) {
    throw structuredError(
      'RUNTIME.BINDING_INVALID',
      'The url has a password, so the password option cannot give another',
      {
        why: 'The connection string and the password option both give a password to log in with.',
        nextActions: [
          {
            kind: 'user-choice',
            label:
              'Remove the password from the connection string, or leave out the password option.',
          },
        ],
        meta: { extension, reason: 'password in url and password option' },
      },
    );
  }
  return password;
}
