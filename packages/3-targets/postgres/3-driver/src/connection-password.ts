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

export function urlHasPassword(url: string): boolean {
  const parsed = whatwgUrlOf(url);
  return (
    parsed !== undefined &&
    (parsed.password !== '' || (parsed.searchParams.get('password') ?? '') !== '')
  );
}

export interface PasswordRefusal {
  readonly message: string;
  readonly why: string;
  readonly fix: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

export function passwordInUrlRefusal(extension: string): PasswordRefusal {
  return {
    message: 'The url has a password, so the password option cannot give another',
    why: 'The connection string and the password option both give a password to log in with.',
    fix: 'Remove the password from the connection string, or leave out the password option.',
    meta: { extension, reason: 'password in url and password option' },
  };
}

export function passwordTypeRefusal(input: {
  readonly extension: string;
  readonly name: string;
  readonly reason: string;
  readonly value: unknown;
}): PasswordRefusal {
  const receivedType = input.value === null ? 'null' : typeof input.value;
  return {
    message: `The ${input.name} must be a string or a function`,
    why: `The ${input.name} is ${receivedType === 'null' ? 'null' : `a ${receivedType}`}, and it must be a string, or a function that returns one or a promise of one.`,
    fix: 'Pass the password as a string, or as a function that returns it or a promise of it.',
    meta: { extension: input.extension, reason: input.reason, receivedType },
  };
}
