import { Pool } from 'pg';
import { expectTypeOf, test } from 'vitest';
import postgres, { type PostgresBinding, type PostgresPassword } from '../src/exports/runtime';
import { contractFromJson } from '../src/exports/static';
import type { Contract } from './fixtures/generated/contract';
import contractJson from './fixtures/generated/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const url = 'postgres://app@db.example.com/app';
const token = async () => 'token';

test('the runtime entry exports the type of a password', () => {
  expectTypeOf<PostgresPassword>().toEqualTypeOf<string | (() => string | Promise<string>)>();
  expectTypeOf<Extract<PostgresBinding, { kind: 'url' }>>().toEqualTypeOf<{
    readonly kind: 'url';
    readonly url: string;
    readonly password?: PostgresPassword;
  }>();
});

test('postgres() takes a password with a url', async () => {
  postgres({ contract, url, password: token });
  postgres({ contract, url, password: () => 'token' });
  postgres({ contract, url, password: 'secret' });
  postgres({ contract, binding: { kind: 'url', url, password: token } });
  await postgres({ contract }).connect({ url, password: token });
  await postgres({ contract }).connect({ binding: { kind: 'url', url, password: 'secret' } });
});

test('postgres() takes a password only with a url', async () => {
  // @ts-expect-error a pg.Pool logs in with its own password
  postgres({ contract, pg: new Pool(), password: token });
  // @ts-expect-error a password goes inside the binding
  postgres({ contract, binding: { kind: 'url', url }, password: token });
  // @ts-expect-error a password names no database
  postgres({ contract, password: token });
  // @ts-expect-error a password is a string or a function that returns one
  postgres({ contract, url, password: 42 });
  // @ts-expect-error a pg.Pool logs in with its own password
  await postgres({ contract }).connect({ pg: new Pool(), password: token });
  // @ts-expect-error a password goes inside the binding
  await postgres({ contract }).connect({ binding: { kind: 'url', url }, password: token });
});
