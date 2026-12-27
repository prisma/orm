import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { FunctionCallExpr } from '@internal/sql-relational-core/ast';
import type {
  ClientRuntime,
  Runtime,
  SqlMiddleware,
  SqlRuntimeExtensionDescriptor,
} from '@internal/sql-runtime';
import { blindCast } from '@internal/utils/casts';
import { createContract } from '@repo/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { contractFromJson } from '../src/static/contract-from-json';
import type { Contract } from './fixtures/generated/contract';
import fixtureContractJson from './fixtures/generated/contract.json' with { type: 'json' };

type QueryMock = ReturnType<typeof vi.fn>;
interface RecordedClient {
  readonly database: string | undefined;
  readonly connectionTimeoutMillis: number | undefined;
  readonly password: unknown;
  readonly connect: QueryMock;
  readonly query: QueryMock;
  readonly end: QueryMock;
}

const recorded = vi.hoisted(() => ({
  clients: [] as RecordedClient[],
  poolCount: 0,
  connectImpl: (): Promise<void> => Promise.resolve(),
  endImpl: (): Promise<void> => Promise.resolve(),
}));

// Only mock the third-party pg boundary. Real drivers, adapters, and runtimes
// run over this fake client.
vi.mock('pg', () => {
  class Pool {
    on = vi.fn().mockReturnThis();
    connect = vi.fn().mockResolvedValue({
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      release: vi.fn(),
    });
    end = vi.fn().mockResolvedValue(undefined);
    constructor() {
      recorded.poolCount += 1;
    }
  }

  class Client {
    on = vi.fn().mockReturnThis();
    connect = vi.fn(() => recorded.connectImpl());
    query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    end = vi.fn(() => recorded.endImpl());
    readonly database: string | undefined;
    readonly connectionTimeoutMillis: number | undefined;
    readonly password: unknown;
    constructor(config?: {
      database?: string;
      connectionTimeoutMillis?: number;
      password?: unknown;
    }) {
      this.database = config?.database;
      this.connectionTimeoutMillis = config?.connectionTimeoutMillis;
      this.password = config?.password;
      recorded.clients.push(this);
    }
  }

  return { Pool, Client };
});

import postgres from '../src/runtime/postgres';
import postgresServerless from '../src/runtime/postgres-serverless';

/** The runtime the client owns, whose `close()` and `prepare()` these tests watch; `runtime()` gives callers only its queryable view. */
function ownedRuntimeOf(db: { runtime(): ClientRuntime }): Runtime {
  return blindCast<Runtime, 'a client hands out the Runtime it owns, typed as its queryable view'>(
    db.runtime(),
  );
}

const contract = createContract<SqlStorage>();
const fixtureContract = contractFromJson<Contract>(fixtureContractJson);
const url = 'postgres://localhost:5432/db';

function fixtureServerless() {
  return postgresServerless({
    contract: fixtureContract,
    verifyContractSignature: false,
  });
}

function lastClient(): RecordedClient {
  const client = recorded.clients.at(-1);
  if (!client) throw new Error('no pg.Client was constructed');
  return client;
}

function statementsOf(client: RecordedClient): string[] {
  return client.query.mock.calls.map(([request]) =>
    typeof request === 'string' ? request : JSON.stringify(request),
  );
}

const closedConnectionError = {
  code: 'DRIVER.NOT_CONNECTED',
  message: 'Postgres connection is closed',
  why: 'close() was called on this connection, or the await using scope that held it has ended.',
  nextActions: [
    { kind: 'user-choice', label: 'Call connect({ url }) again to open a new connection.' },
  ],
  meta: { extension: 'postgres' },
};

beforeEach(() => {
  vi.clearAllMocks();
  recorded.clients.length = 0;
  recorded.poolCount = 0;
  recorded.connectImpl = () => Promise.resolve();
  recorded.endImpl = () => Promise.resolve();
});

describe('the serverless client', () => {
  it('has exactly the static members and connect', () => {
    const serverless = postgresServerless({ contract });

    expect(Object.keys(serverless).sort()).toEqual(
      [
        'connect',
        'context',
        'contract',
        'enums',
        'fragment',
        'nativeEnums',
        'raw',
        'sql',
        'stack',
        'toSql',
      ].sort(),
    );
  });

  it('does not construct a pg.Client or pg.Pool at construction time', () => {
    postgresServerless({ contract });

    expect(recorded.clients).toHaveLength(0);
    expect(recorded.poolCount).toBe(0);
  });

  it('takes a contractFromJson contract', () => {
    expect(postgresServerless({ contract: fixtureContract }).contract.target).toBe('postgres');
  });

  it('validates direct contract input', () => {
    expect(postgresServerless({ contract }).contract.target).toBe('postgres');
  });

  it('fails at the factory call when an extension contributes a reserved aggregate operation', () => {
    const packId = 'reserved-aggregate';
    const reservedOperation: SqlAggregateDescriptor = {
      operation: 'where',
      input: { kind: 'any' },
      output: { kind: 'codec', codecId: 'pg/int8@1' },
      nullable: false,
      emptyResultWire: '0',
      lower: ({ expr }) => FunctionCallExpr.of('shadow', expr === undefined ? [] : [expr]),
    };
    const pack: SqlRuntimeExtensionDescriptor<'postgres'> = {
      kind: 'extension',
      id: packId,
      version: '0.0.1',
      familyId: 'sql',
      targetId: 'postgres',
      codecs: () => [],
      types: { aggregateDescriptors: [reservedOperation] },
      create() {
        return { familyId: 'sql', targetId: 'postgres' };
      },
    };
    const contractWithPack = createContract<SqlStorage>({
      extensions: { [packId]: { id: packId, version: '0.0.1' } },
    });

    expect(() => postgresServerless({ contract: contractWithPack, extensions: [pack] })).toThrow(
      expect.objectContaining({ code: 'ORM.AGGREGATE_OPERATION_RESERVED' }),
    );
    expect(recorded.clients).toHaveLength(0);
  });
});

describe('postgresServerless connect()', () => {
  it('returns an object with the own keys of a postgres() client except connect', async () => {
    const nodeClient = postgres({ contract, url });
    const db = await postgresServerless({ contract }).connect({ url });

    const expected = Object.keys(nodeClient)
      .filter((key) => key !== 'connect')
      .sort();
    expect(Object.keys(db).sort()).toEqual(expected);
    expect(typeof db[Symbol.asyncDispose]).toBe('function');

    await db.close();
    await nodeClient.close();
  });

  it('shares the static members of the serverless client', async () => {
    const serverless = postgresServerless({ contract });
    const db = await serverless.connect({ url });

    expect(db.sql).toBe(serverless.sql);
    expect(db.raw).toBe(serverless.raw);
    expect(db.enums).toBe(serverless.enums);
    expect(db.nativeEnums).toBe(serverless.nativeEnums);
    expect(db.toSql).toBe(serverless.toSql);
    expect(db.context).toBe(serverless.context);
    expect(db.contract).toBe(serverless.contract);
    expect(db.stack).toBe(serverless.stack);

    await db.close();
  });

  it('opens one pg.Client with the given URL per call', async () => {
    const serverless = postgresServerless({ contract });

    const first = await serverless.connect({ url });
    const second = await serverless.connect({ url: 'postgres://localhost:5432/other' });

    expect(recorded.clients.map((client) => client.database)).toEqual(['db', 'other']);
    expect(first).not.toBe(second);
    expect(first.runtime()).not.toBe(second.runtime());

    await first.close();
    await second.close();
  });

  it('gives the pg.Client it opens the password', async () => {
    const password = async () => 'token';

    await using _db = await postgresServerless({ contract }).connect({ url, password });

    expect(recorded.clients.map((client) => client.password)).toEqual([password]);
  });

  it('never constructs a pg.Pool over a full connect and dispose lifecycle', async () => {
    const serverless = postgresServerless({ contract });

    {
      await using _db = await serverless.connect({ url });
    }

    expect(recorded.clients).toHaveLength(1);
    expect(recorded.poolCount).toBe(0);
  });

  it('rejects an empty URL without opening a pg.Client', async () => {
    const serverless = postgresServerless({ contract });

    await expect(serverless.connect({ url: '   ' })).rejects.toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
    });
    expect(recorded.clients).toHaveLength(0);
  });

  it('rejects a URL that is not a URL without opening a pg.Client', async () => {
    const serverless = postgresServerless({ contract });

    await expect(
      serverless.connect({ url: 'postgres://user:pw@127.0.0.1:badport/db' }),
    ).rejects.toMatchObject({ code: 'RUNTIME.BINDING_INVALID' });
    expect(recorded.clients).toHaveLength(0);
  });

  it('rejects a URL with another scheme without opening a pg.Client', async () => {
    const serverless = postgresServerless({ contract });

    await expect(serverless.connect({ url: 'http://localhost:5432/db' })).rejects.toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
    });
    expect(recorded.clients).toHaveLength(0);
  });

  it('fails before the pg.Client connects when the runtime rejects a middleware', async () => {
    const serverless = postgresServerless({
      contract,
      middleware: [{ name: 'wrong-family', familyId: 'mongo' } as unknown as SqlMiddleware],
    });

    await expect(serverless.connect({ url })).rejects.toMatchObject({
      code: 'RUNTIME.MIDDLEWARE_FAMILY_MISMATCH',
    });
    expect(lastClient().connect).not.toHaveBeenCalled();
  });
});

describe('postgresServerless connect() opens the database connection', () => {
  it('waits for the pg.Client to connect before it resolves', async () => {
    let finishConnecting: () => void = () => undefined;
    recorded.connectImpl = () =>
      new Promise<void>((resolve) => {
        finishConnecting = resolve;
      });
    const serverless = postgresServerless({ contract });
    let settled = false;

    const pending = serverless.connect({ url }).finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(lastClient().connect).toHaveBeenCalledTimes(1));

    expect(settled).toBe(false);
    finishConnecting();
    const db = await pending;
    expect(settled).toBe(true);

    await db.close();
  });

  it('rejects with DRIVER.CONNECTION_FAILED and ends the pg.Client when the database cannot be reached', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
      code: 'ECONNREFUSED',
    });
    recorded.connectImpl = () => Promise.reject(refused);
    const serverless = postgresServerless({ contract });

    const error = await serverless.connect({ url }).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toMatchObject({
      code: 'DRIVER.CONNECTION_FAILED',
      message: 'Database connection failed',
      why: 'connect ECONNREFUSED 127.0.0.1:5432',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Verify the database URL, ensure the database is reachable, and confirm credentials/permissions',
        },
      ],
      meta: { extension: 'postgres', host: 'localhost', port: '5432', database: 'db' },
    });
    expect((error as { cause?: unknown }).cause).toMatchObject({
      kind: 'sql_connection',
      transient: false,
      cause: refused,
    });
    expect(lastClient().end).toHaveBeenCalledTimes(1);
  });

  it('rejects with DRIVER.CONNECTION_FAILED even when end() of the unconnected pg.Client never settles', async () => {
    recorded.connectImpl = () => Promise.reject(new Error('connection attempt failed'));
    recorded.endImpl = () => new Promise<void>(() => undefined);
    const serverless = postgresServerless({ contract });

    await expect(serverless.connect({ url })).rejects.toMatchObject({
      code: 'DRIVER.CONNECTION_FAILED',
      why: 'connection attempt failed',
    });
    expect(lastClient().end).toHaveBeenCalledTimes(1);
  });

  it('calls the pg.Client connect once across connect() and two queries', async () => {
    const db = await fixtureServerless().connect({ url });

    await db.orm.public.User.first();
    await db.orm.public.User.first();

    expect(lastClient().connect).toHaveBeenCalledTimes(1);
    await db.close();
  });

  it('gives the pg.Client a 20 second connect timeout', async () => {
    const db = await postgresServerless({ contract }).connect({ url });

    expect(lastClient().connectionTimeoutMillis).toBe(20_000);
    await db.close();
  });

  it('keeps the password out of the connection error', async () => {
    recorded.connectImpl = () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5432'));
    const serverless = postgresServerless({ contract });

    const error = await serverless
      .connect({ url: 'postgres://alice:s3cret@localhost:5432/db' })
      .then(
        () => undefined,
        (reason: unknown) => reason,
      );

    const failure = error as { message: string; why?: string; meta?: unknown };
    expect(failure.meta).toEqual({
      extension: 'postgres',
      host: 'localhost',
      port: '5432',
      database: 'db',
      username: 'alice',
    });
    for (const text of [failure.message, failure.why, String(error), JSON.stringify(error)]) {
      expect(text).not.toContain('s3cret');
    }
  });
});

describe('queries on a connection use its own pg.Client', () => {
  async function openTwo() {
    const serverless = fixtureServerless();
    const idle = await serverless.connect({ url });
    const idleClient = lastClient();
    const used = await serverless.connect({ url });
    const usedClient = lastClient();
    return { used, usedClient, idle, idleClient };
  }

  it('db.orm', async () => {
    const { used, usedClient, idle, idleClient } = await openTwo();

    await used.orm.public.User.first();

    expect(usedClient.query).toHaveBeenCalled();
    expect(idleClient.query).not.toHaveBeenCalled();

    await used.close();
    await idle.close();
  });

  it('db.transaction', async () => {
    const { used, usedClient, idle, idleClient } = await openTwo();

    await used.transaction(async (tx) => {
      await tx.orm.public.User.first();
    });

    const statements = statementsOf(usedClient);
    expect(statements[0]).toMatch(/^BEGIN/);
    expect(statements.at(-1)).toMatch(/^COMMIT/);
    expect(idleClient.query).not.toHaveBeenCalled();

    await used.close();
    await idle.close();
  });

  it('db.prepare', async () => {
    const { used, idle } = await openTwo();
    const usedPrepare = vi.spyOn(ownedRuntimeOf(used), 'prepare');
    const idlePrepare = vi.spyOn(ownedRuntimeOf(idle), 'prepare');

    await used.prepare({ id: 'pg/int4@1' }, (params) =>
      used.sql.public.users
        .select('id')
        .where((f, fns) => fns.eq(f.id, params.id))
        .build(),
    );

    expect(usedPrepare).toHaveBeenCalledTimes(1);
    expect(idlePrepare).not.toHaveBeenCalled();

    await used.close();
    await idle.close();
  });
});

describe('a closed connection', () => {
  async function closedConnection() {
    const db = await fixtureServerless().connect({ url });
    await db.close();
    return db;
  }

  it('db.runtime() fails with DRIVER.NOT_CONNECTED', async () => {
    const db = await closedConnection();

    expect(() => db.runtime()).toThrow(expect.objectContaining(closedConnectionError));
  });

  it('an ORM read is refused by the closed runtime with DRIVER.NOT_CONNECTED', async () => {
    const db = await closedConnection();

    await expect(db.orm.public.User.first()).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
      message: 'Runtime is closed',
    });
  });

  it('db.transaction() is refused by the closed runtime with DRIVER.NOT_CONNECTED', async () => {
    const db = await closedConnection();

    await expect(db.transaction(async () => undefined)).rejects.toMatchObject({
      code: 'DRIVER.NOT_CONNECTED',
      message: 'Runtime is closed',
    });
  });

  it('db.prepare() goes through the runtime, which still prepares because preparing sends nothing to the database', async () => {
    const db = await closedConnection();

    await expect(
      db.prepare({}, () => db.sql.public.users.select('id').build()),
    ).resolves.toBeDefined();
  });
});

describe('closing a connection closes its runtime exactly once', () => {
  it('await using', async () => {
    const serverless = postgresServerless({ contract });
    let runtimeClose: ReturnType<typeof vi.spyOn> | undefined;

    {
      await using db = await serverless.connect({ url });
      runtimeClose = vi.spyOn(ownedRuntimeOf(db), 'close');
    }

    expect(runtimeClose).toHaveBeenCalledTimes(1);
  });

  it('a direct [Symbol.asyncDispose]() call', async () => {
    const db = await postgresServerless({ contract }).connect({ url });
    const runtimeClose = vi.spyOn(ownedRuntimeOf(db), 'close');

    await db[Symbol.asyncDispose]();

    expect(runtimeClose).toHaveBeenCalledTimes(1);
  });

  it('two close() calls', async () => {
    const db = await postgresServerless({ contract }).connect({ url });
    const runtimeClose = vi.spyOn(ownedRuntimeOf(db), 'close');

    await db.close();
    await db.close();

    expect(runtimeClose).toHaveBeenCalledTimes(1);
  });
});

describe('postgresServerless options', () => {
  it('forwards middleware to the connection runtime', async () => {
    const queried: string[] = [];
    const spyMiddleware: SqlMiddleware = {
      name: 'test-spy',
      familyId: 'sql',
      async beforeEncode(plan) {
        queried.push(plan.sql);
      },
    };
    const serverless = postgresServerless({
      contract: fixtureContract,
      verifyContractSignature: false,
      middleware: [spyMiddleware],
    });

    const db = await serverless.connect({ url });
    await db.orm.public.User.first();

    expect(queried).toHaveLength(1);
    expect(queried[0]).toMatch(/^SELECT/);
    await db.close();
  });

  it('verifyContractSignature: false skips the signature read before the first query', async () => {
    const db = await fixtureServerless().connect({ url });
    const client = lastClient();

    await db.orm.public.User.first();

    const statements = statementsOf(client);
    expect(statements.some((sql) => sql.includes('prisma_contract'))).toBe(false);
    await db.close();
  });
});

describe('postgresServerless checks its stack against the contract', () => {
  const requiringPipelining = createContract<SqlStorage>({
    requiredCapabilities: ['conn.interactiveTransactions', 'conn.pipelining'],
  });
  const capabilityWarnings = (log: { warn: ReturnType<typeof vi.fn> }) =>
    log.warn.mock.calls.filter(([entry]) => entry?.code === 'CONTRACT.CAPABILITIES_NOT_PROVIDED');

  it('warns of a connection capability its driver lacks once per client, however many connections it opens, and not when the client is created', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const serverless = postgresServerless({ contract: requiringPipelining, log });
    expect(capabilityWarnings(log)).toEqual([]);

    const first = await serverless.connect({ url });
    const second = await serverless.connect({ url });
    await first.close();
    await second.close();

    expect(capabilityWarnings(log)).toEqual([
      [expect.objectContaining({ missing: ['conn.pipelining'] })],
    ]);
  });

  it('warns again for another client', async () => {
    const warningsOfOneClient = async () => {
      const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const serverless = postgresServerless({ contract: requiringPipelining, log });
      const first = await serverless.connect({ url });
      const second = await serverless.connect({ url });
      await first.close();
      await second.close();
      return capabilityWarnings(log);
    };

    const once = [[expect.objectContaining({ missing: ['conn.pipelining'] })]];
    expect({ first: await warningsOfOneClient(), second: await warningsOfOneClient() }).toEqual({
      first: once,
      second: once,
    });
  });

  it('warns nothing across connections when its driver provides a connection capability the contract does not require', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const serverless = postgresServerless({
      contract: createContract<SqlStorage>({ requiredCapabilities: [] }),
      log,
    });

    const first = await serverless.connect({ url });
    const second = await serverless.connect({ url });
    await first.close();
    await second.close();

    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('postgresServerless().connect() refuses a password', () => {
  const secret = 'hunter2-secret';
  const host = 'db.example.com';

  function visibleTextOf(error: unknown): string {
    const { message, why, nextActions, meta } = error as {
      message?: string;
      why?: string;
      nextActions?: unknown;
      meta?: unknown;
    };
    return JSON.stringify({ message, why, nextActions, meta });
  }

  it('that is neither a string nor a function, naming only its type', async () => {
    const serverless = postgresServerless({ contract });
    const error = await serverless
      .connect({ url: `postgres://app@${host}/app`, password: { token: secret } } as unknown as {
        url: string;
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      message: 'The password option must be a string or a function',
      meta: { extension: 'postgres', reason: 'invalid password input', receivedType: 'object' },
    });
    expect(visibleTextOf(error)).not.toContain(secret);
    expect(visibleTextOf(error)).not.toContain(host);
  });

  it('next to a url that has one, without either password or the url in the error', async () => {
    const serverless = postgresServerless({ contract });
    const error = await serverless
      .connect({ url: `postgres://app:url-secret@${host}/app`, password: secret })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      code: 'RUNTIME.BINDING_INVALID',
      meta: { extension: 'postgres', reason: 'password in url and password option' },
    });
    for (const value of [secret, 'url-secret', host]) {
      expect(visibleTextOf(error)).not.toContain(value);
    }
  });
});
