import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import postgres from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import { resolveOptionalPostgresBinding, resolvePostgresBinding } from '../src/runtime/binding';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const host = 'db.example.com';
const url = `postgres://app@${host}:5432/app`;
const secret = 'hunter2-secret';

type Input = Parameters<typeof resolvePostgresBinding>[0];
type Fields = Parameters<typeof resolveOptionalPostgresBinding>[0];

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

function visibleTextOf(error: unknown): string {
  const { message, why, nextActions, meta } = error as {
    message?: string;
    why?: string;
    nextActions?: unknown;
    meta?: unknown;
  };
  return JSON.stringify({ message, why, nextActions, meta });
}

function expectRefusalWithoutValues(error: unknown, values: readonly string[]) {
  expect(error).toMatchObject({ code: 'RUNTIME.BINDING_INVALID' });
  const text = visibleTextOf(error);
  for (const value of values) expect(text).not.toContain(value);
}

describe('a password with a url', () => {
  it('is kept on the url binding when it is a function', () => {
    const password = async () => secret;

    expect(resolvePostgresBinding({ url, password })).toEqual({ kind: 'url', url, password });
  });

  it('is kept on the url binding when it is a string', () => {
    expect(resolvePostgresBinding({ url, password: secret })).toEqual({
      kind: 'url',
      url,
      password: secret,
    });
  });

  it('is kept when it comes inside a url binding', () => {
    const password = () => secret;

    expect(resolvePostgresBinding({ binding: { kind: 'url', url, password } })).toEqual({
      kind: 'url',
      url,
      password,
    });
  });

  it('leaves the url binding without a password when none is given', () => {
    expect(resolvePostgresBinding({ url })).toEqual({ kind: 'url', url });
  });
});

describe('a password that is neither a string nor a function', () => {
  it('is refused next to url, naming only its type', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({ url, password: { token: secret } } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: 'The password option must be a string or a function',
      meta: { extension: 'postgres', reason: 'invalid password input', receivedType: 'object' },
    });
    expectRefusalWithoutValues(error, [secret, host]);
  });

  it('is refused inside a url binding, naming only its type', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({
        binding: { kind: 'url', url, password: 987_654_321 },
      } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: 'The password in the binding option must be a string or a function',
      meta: { extension: 'postgres', reason: 'invalid binding password', receivedType: 'number' },
    });
    expectRefusalWithoutValues(error, ['987654321', host]);
  });
});

describe('a password without a url', () => {
  it('is refused next to a pg.Pool', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({ pg: new Pool(), password: secret } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: 'The password option is taken only with a url',
      meta: { extension: 'postgres', reason: 'password without url' },
    });
    expectRefusalWithoutValues(error, [secret]);
  });

  it('is refused next to a pg.Client', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({ pg: new Client(), password: () => secret } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: 'The password option is taken only with a url',
      meta: { extension: 'postgres', reason: 'password without url' },
    });
  });

  it('is refused next to a binding, and asks for it inside a url binding', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({
        binding: { kind: 'url', url },
        password: secret,
      } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: 'The password option is taken only with a url',
      nextActions: [
        {
          kind: 'user-choice',
          label: "Pass the password inside the binding: binding: { kind: 'url', url, password }.",
        },
      ],
      meta: { extension: 'postgres', reason: 'password without url' },
    });
    expectRefusalWithoutValues(error, [secret, host]);
  });

  it('is refused inside a pgPool binding', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({
        binding: { kind: 'pgPool', pool: new Pool(), password: secret },
      } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: "The binding option takes a password only with kind 'url'",
      meta: { extension: 'postgres', reason: 'password without url', receivedKind: 'pgPool' },
    });
    expectRefusalWithoutValues(error, [secret]);
  });

  it('is refused inside a pgClient binding', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({
        binding: { kind: 'pgClient', client: new Client(), password: () => secret },
      } as unknown as Input),
    );

    expect(error).toMatchObject({
      message: "The binding option takes a password only with kind 'url'",
      meta: { extension: 'postgres', reason: 'password without url', receivedKind: 'pgClient' },
    });
  });

  it('is refused when no database input is given', () => {
    const error = thrownBy(() =>
      resolveOptionalPostgresBinding({ password: secret } as unknown as Fields, {
        extension: 'test-client',
        kinds: { url: true, pgPool: true },
      }),
    );

    expect(error).toMatchObject({
      message: 'The password option is taken only with a url',
      meta: { extension: 'test-client', reason: 'password without url' },
    });
    expectRefusalWithoutValues(error, [secret]);
  });
});

describe('a password together with a url that has one', () => {
  const urlSecret = 'url-secret';
  const urlWithPassword = `postgres://app:${urlSecret}@${host}:5432/app`;

  it('is refused next to url, without either password or the url in the error', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({ url: urlWithPassword, password: secret }),
    );

    expect(error).toMatchObject({
      message: 'The url has a password, so the password option cannot give another',
      meta: { extension: 'postgres', reason: 'password in url and password option' },
    });
    expectRefusalWithoutValues(error, [secret, urlSecret, host]);
  });

  it('is refused inside a url binding', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({
        binding: { kind: 'url', url: urlWithPassword, password: () => secret },
      }),
    );

    expect(error).toMatchObject({
      message: 'The url has a password, so the password option cannot give another',
      meta: { extension: 'postgres', reason: 'password in url and password option' },
    });
    expectRefusalWithoutValues(error, [urlSecret, host]);
  });

  it('is refused when the url gives its password as a query parameter', () => {
    const error = thrownBy(() =>
      resolvePostgresBinding({ url: `${url}?password=${urlSecret}`, password: secret }),
    );

    expect(error).toMatchObject({
      meta: { extension: 'postgres', reason: 'password in url and password option' },
    });
    expectRefusalWithoutValues(error, [secret, urlSecret, host]);
  });
});

describe('postgres() with a password', () => {
  it('refuses a password next to pg when the client is created', () => {
    const error = thrownBy(() =>
      postgres({ contract, pg: new Pool(), password: secret } as unknown as Parameters<
        typeof postgres<Contract>
      >[0]),
    );

    expect(error).toMatchObject({ meta: { reason: 'password without url' } });
    expectRefusalWithoutValues(error, [secret]);
  });

  it('refuses a password with no database input when the client is created', () => {
    const error = thrownBy(() =>
      postgres({ contract, password: secret } as unknown as Parameters<
        typeof postgres<Contract>
      >[0]),
    );

    expect(error).toMatchObject({ meta: { reason: 'password without url' } });
  });

  it('refuses a password given to connect() with a url that has one', async () => {
    const db = postgres({ contract });
    const error = await db
      .connect({ url: `postgres://app:url-secret@${host}/app`, password: secret })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ meta: { reason: 'password in url and password option' } });
    expectRefusalWithoutValues(error, [secret, 'url-secret', host]);
    await db.close();
  });
});
