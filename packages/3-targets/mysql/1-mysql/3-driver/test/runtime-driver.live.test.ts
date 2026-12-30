import { connect, createServer, type Socket } from 'node:net';
import { inspect } from 'node:util';
import type { SqlTransaction } from '@internal/sql-relational-core/ast';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it, vi } from 'vitest';
import { type DriverServer, driverServers } from './live-servers';

function describeRuntimeDriver(server: DriverServer): void {
  async function collect<Row>(rows: AsyncIterable<Row>): Promise<Row[]> {
    const out: Row[] = [];
    for await (const row of rows) out.push(row);
    return out;
  }

  type DriverOptions = Parameters<typeof server.runtime.create>[0];

  async function withDriver<T>(
    url: string,
    fn: (driver: ReturnType<typeof server.runtime.create>) => Promise<T>,
    options?: DriverOptions,
  ): Promise<T> {
    const driver = server.runtime.create(options);
    await driver.connect({ kind: 'url', url });
    try {
      return await fn(driver);
    } finally {
      await driver.close();
    }
  }

  const slowRows =
    "WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 200) SELECT CONNECTION_ID() AS cid, n, SLEEP(0.05) AS z, REPEAT('x', 40000) AS pad FROM s";

  async function drain(rows: AsyncIterator<unknown>): Promise<void> {
    while (!(await rows.next()).done) {}
  }

  /** A quarter of a million rows with no pause between them, which take a moment to read to the end. */
  const manyRows =
    "WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 500) SELECT a.n, b.n AS m, REPEAT('x', 100) AS pad FROM s a, s b";

  const tenSlowRows =
    'WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 10) SELECT n, SLEEP(0.05) AS z FROM s';

  const numbers =
    'SELECT n FROM (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3) AS t ORDER BY n';

  const streaming = { stream: true } as const;
  const single = { stream: true, poolOptions: { max: 1 } } as const;

  const twoHundredNumbers =
    'WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 200) SELECT n FROM s';

  const closed = { code: 'RUNTIME.TRANSACTION_CLOSED' };

  /** Runs `fn` with an open transaction whose queries stream, on a table `t` with a number `n`. */
  async function withTransactionOnStream(
    fn: (on: {
      readonly driver: ReturnType<typeof server.runtime.create>;
      readonly transaction: SqlTransaction;
      readonly stored: () => Promise<number[]>;
    }) => Promise<void>,
  ): Promise<void> {
    await withMysqlDatabase(
      ({ url }) =>
        withDriver(
          url,
          async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
            const connection = await driver.acquireConnection();
            const stored = async () =>
              (
                await collect(
                  connection.query<{ n: string }>({ sql: 'SELECT n FROM t ORDER BY n' }),
                )
              ).map(({ n }) => Number(n));
            try {
              await fn({ driver, transaction: await connection.beginTransaction(), stored });
            } finally {
              await connection.release();
            }
          },
          streaming,
        ),
      server.urlVariable,
    );
  }

  /** MySQL's names for the commands a client sends, by the first byte of the command packet. */
  const COMMAND_NAMES: Readonly<Record<number, string>> = {
    1: 'COM_QUIT',
    3: 'COM_QUERY',
    14: 'COM_PING',
    22: 'COM_STMT_PREPARE',
    23: 'COM_STMT_EXECUTE',
    25: 'COM_STMT_CLOSE',
    31: 'COM_RESET_CONNECTION',
  };

  /**
   * Runs `fn` with a URL that reaches the server through a local proxy, which counts the connections the client opens and the commands it sends, by MySQL's name for each, and records each `KILL` statement. They are counted where the client makes them: the server's own statistics for an account miss a connection for a moment while it closes, so a count read then is one short. With `closeAfterKill`, the proxy passes a `KILL` statement on to the server and then closes the client's side of that connection before the reply comes back.
   */
  async function withCountingProxy<T>(
    url: string,
    fn: (
      proxyUrl: URL,
      counts: { opened(): number; commands(): Record<string, number>; kills(): string[] },
    ) => Promise<T>,
    options: { readonly closeAfterKill?: boolean } = {},
  ): Promise<T> {
    const target = new URL(url);
    let opened = 0;
    const commands: Record<string, number> = {};
    const kills: string[] = [];
    const sockets = new Set<Socket>();
    const clients = new Set<Socket>();
    const proxy = createServer((client) => {
      opened += 1;
      clients.add(client);
      client.on('close', () => clients.delete(client));
      const upstream = connect(Number(target.port || 3306), target.hostname);
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      }
      let pending = Buffer.alloc(0);
      client.on('data', (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 4 && pending.length >= 4 + pending.readUIntLE(0, 3)) {
          const length = pending.readUIntLE(0, 3);
          const startsCommand = pending[3] === 0 && length > 0;
          if (startsCommand) {
            const name = COMMAND_NAMES[pending[4] ?? -1] ?? `0x${pending[4]?.toString(16)}`;
            commands[name] = (commands[name] ?? 0) + 1;
            const statement = pending.subarray(5, 4 + length).toString('utf8');
            if (name === 'COM_QUERY' && /^KILL\b/i.test(statement)) {
              kills.push(statement);
              if (options.closeAfterKill) setImmediate(() => client.destroy());
            }
          }
          pending = pending.subarray(4 + length);
        }
      });
      client.pipe(upstream).pipe(client);
      client.on('error', () => upstream.destroy());
      upstream.on('error', () => client.destroy());
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const proxyUrl = new URL(url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(address.port);
    try {
      return await fn(proxyUrl, {
        opened: () => opened,
        commands: () => ({ ...commands }),
        kills: () => [...kills],
      });
    } finally {
      await connectionsClosed(clients);
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.close(resolve));
    }
  }

  /**
   * Waits for the connections through the proxy to close, and fails if any is still open after five seconds. After `fn` closes its driver, every connection it opened, its pool's and its cancel connection, should close.
   */
  async function connectionsClosed(clients: ReadonlySet<Socket>): Promise<void> {
    const deadline = Date.now() + 5000;
    while (clients.size > 0) {
      if (Date.now() >= deadline) {
        throw new Error(
          `${clients.size} connection(s) through the test proxy still open after 5 s`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Runs `fn` against a proxy that passes the first `allowed` connections to the server and closes every later one at once, as a server that accepts no more connections would. */
  async function withProxyAcceptingOnly<T>(
    allowed: number,
    url: string,
    fn: (proxyUrl: URL, refused: () => number) => Promise<T>,
  ): Promise<T> {
    const target = new URL(url);
    let accepted = 0;
    let refused = 0;
    const sockets = new Set<Socket>();
    const proxy = createServer((client) => {
      if (accepted >= allowed) {
        refused += 1;
        client.destroy();
        return;
      }
      accepted += 1;
      const upstream = connect(Number(target.port || 3306), target.hostname);
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => sockets.delete(socket));
      }
      client.pipe(upstream).pipe(client);
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const proxyUrl = new URL(url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(address.port);
    try {
      return await fn(proxyUrl, () => refused);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.close(resolve));
    }
  }

  /** Runs `fn` against a proxy that delivers every byte a connection sends after its first `KILL QUERY` four seconds late, in order, as a slow network would, even after the client closes it. */
  async function withKillDelayingProxy<T>(
    url: string,
    fn: (proxyUrl: URL) => Promise<T>,
  ): Promise<T> {
    const target = new URL(url);
    const sockets = new Set<Socket>();
    const timers = new Set<NodeJS.Timeout>();
    const proxy = createServer((client) => {
      const upstream = connect(Number(target.port || 3306), target.hostname);
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => sockets.delete(socket));
      }
      let delayed = false;
      let chain = Promise.resolve();
      client.on('data', (chunk: Buffer) => {
        if (chunk.includes(Buffer.from('KILL QUERY'))) delayed = true;
        if (!delayed) {
          upstream.write(chunk);
          return;
        }
        chain = chain.then(
          () =>
            new Promise<void>((resolve) => {
              const timer = setTimeout(() => {
                timers.delete(timer);
                if (!upstream.destroyed) upstream.write(chunk);
                resolve();
              }, 4000);
              timers.add(timer);
            }),
        );
      });
      client.on('close', () => {
        void chain.then(() => upstream.end());
      });
      upstream.on('data', (chunk: Buffer) => {
        if (!client.destroyed) client.write(chunk);
      });
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const proxyUrl = new URL(url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(address.port);
    try {
      return await fn(proxyUrl);
    } finally {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.close(resolve));
    }
  }

  /** Runs `fn` against a proxy that drops any connection on which the client sends `KILL`, as a network failure during the package's background `KILL` would. */
  async function withKillDroppingProxy<T>(
    url: string,
    fn: (proxyUrl: URL, kills: () => number) => Promise<T>,
  ): Promise<T> {
    const target = new URL(url);
    let kills = 0;
    const sockets = new Set<Socket>();
    const proxy = createServer((client) => {
      const upstream = connect(Number(target.port || 3306), target.hostname);
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => {
          sockets.delete(socket);
          client.destroy();
          upstream.destroy();
        });
      }
      client.on('data', (chunk: Buffer) => {
        if (chunk.includes(Buffer.from('KILL '))) {
          kills += 1;
          client.destroy();
        } else {
          upstream.write(chunk);
        }
      });
      upstream.pipe(client);
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const proxyUrl = new URL(url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(address.port);
    try {
      return await fn(proxyUrl, () => kills);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => proxy.close(resolve));
    }
  }

  async function freePort(): Promise<number> {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    await new Promise((resolve) => server.close(resolve));
    if (address === null || typeof address === 'string') throw new Error('no port');
    return address.port;
  }

  async function connectionId(driver: ReturnType<typeof server.runtime.create>) {
    const [row] = await collect(
      driver.query<{ id: bigint }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
    );
    return row?.id;
  }

  describe(`${server.displayName} runtime driver`, { timeout: timeouts.databaseOperation }, () => {
    it('streams an integer, a datetime and JSON as text, and a value the package writes into the statement', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            expect(
              await collect(
                driver.query({
                  sql: "SELECT 42 AS i, CAST('2024-01-02 03:04:05.678' AS DATETIME(3)) AS d, JSON_ARRAY(1, 'a') AS j, ? AS p",
                  params: ["it's"],
                }),
              ),
            ).toEqual([{ i: '42', d: '2024-01-02 03:04:05.678', j: '[1, "a"]', p: "it's" }]);
          }),
        server.urlVariable,
      );
    });

    it('reports the id MySQL generated for the one row an insert added, and none for a multi-row insert or an update', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({
              sql: 'CREATE TABLE t (id INT AUTO_INCREMENT PRIMARY KEY, n INT)',
            });
            expect({
              one: await driver.execute({ sql: 'INSERT INTO t (n) VALUES (?1)', params: [1] }),
              two: await driver.execute({
                sql: 'INSERT INTO t (n) VALUES (?1), (?2)',
                params: [2, 3],
              }),
              updated: await driver.execute({
                sql: 'UPDATE t SET n = ?1 WHERE id = 1',
                params: [4],
              }),
            }).toEqual({
              one: { affectedRows: 1, insertId: '1' },
              two: { affectedRows: 2 },
              updated: { affectedRows: 1 },
            });
          }),
        server.urlVariable,
      );
    });

    it('fills only the placeholders outside quoted text, so a value cannot leave its literal', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            const value = "' OR 1=1 OR '";
            expect({
              rows: await collect(
                driver.query({
                  sql: "SELECT 'why?' AS q, `a?` AS v FROM (SELECT ? AS `a?`) AS t /* ? */ WHERE \"?\" = '?'",
                  params: [value],
                }),
              ),
              stats: await driver.execute({
                sql: "SELECT 'why?', ?",
                params: [value],
              }),
            }).toEqual({ rows: [{ q: 'why?', v: value }], stats: { affectedRows: 0 } });
            await expect(
              collect(driver.query({ sql: "SELECT '?' AS q", params: [value] })),
            ).rejects.toMatchObject({ code: 'RUNTIME.PARAM_PLACEHOLDER_MISMATCH' });
          }),
        server.urlVariable,
      );
    });

    it('refuses a charset in the URL, and keeps a value whose characters a narrow charset would turn into quotes inside its literal', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const latin1 = new URL(url);
        latin1.searchParams.set('charset', 'latin1');
        const narrow = server.runtime.create();
        await expect(narrow.connect({ kind: 'url', url: latin1.toString() })).rejects.toMatchObject(
          {
            code: 'RUNTIME.BINDING_INVALID',
          },
        );
        await withDriver(url, async (driver) => {
          const leaks = [];
          for (const value of ['ħ OR TRUE -- ', "¥' OR TRUE -- "]) {
            leaks.push(
              ...(await collect(
                driver.query({
                  sql: "SELECT 'leaked' AS r FROM DUAL WHERE 'secret' = ?1",
                  params: [value],
                }),
              )),
            );
          }
          expect(leaks).toEqual([]);
        });
      }, server.urlVariable);
    });

    it('keeps every hostile value inside its literal and reads it back exactly, refuses them while a held connection has NO_BACKSLASH_ESCAPES on, and takes them again once it is off', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            const texts = [
              "' OR TRUE -- ",
              "\\' OR TRUE -- ",
              '\\',
              "''\\''",
              'it\'s \\ a\nb\u0000c\u001ad\r"e`',
              'ħ¥€😀 \u00a0',
              '?1 ? ?2',
            ];
            const bytes = new Uint8Array([
              0x27, 0x5c, 0x00, 0x1a, 0xff, 0xc3, 0x28, 0x22, 0x5c, 0x27,
            ]);
            const connection = await driver.acquireConnection();
            const run = async () => {
              const leaked = [];
              for (const value of [...texts, bytes]) {
                leaked.push(
                  ...(await collect(
                    connection.query({
                      sql: "SELECT 'leaked' AS r FROM DUAL WHERE 'secret' = ?1",
                      params: [value],
                    }),
                  )),
                );
              }
              const [row] = await collect(
                connection.query<Record<string, unknown>>({
                  sql: `SELECT ${[...texts, bytes].map((_, i) => `?${i + 1} AS v${i}`).join(', ')}`,
                  params: [...texts, bytes],
                }),
              );
              const [mode] = await collect(
                connection.query({
                  sql: "SELECT FIND_IN_SET('NO_BACKSLASH_ESCAPES', @@SESSION.sql_mode) > 0 AS nbe",
                }),
              );
              return { leaked, read: Object.values(row ?? {}), mode };
            };
            const setMode = (sql: string) => connection.execute({ sql });
            try {
              const before = await run();
              await setMode(
                "SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_BACKSLASH_ESCAPES')",
              );
              const on = await run().catch((error: unknown) => error);
              await setMode(
                "SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'NO_BACKSLASH_ESCAPES', '')",
              );
              const off = await run();
              const exact = { leaked: [], read: [...texts, bytes] };
              expect({ before, on, off }).toEqual({
                before: { ...exact, mode: { nbe: '0' } },
                on: expect.objectContaining({
                  code: 'RUNTIME.SQL_MODE_UNSUPPORTED',
                  meta: { sqlMode: 'NO_BACKSLASH_ESCAPES', params: 1 },
                }),
                off: { ...exact, mode: { nbe: '0' } },
              });
            } finally {
              await connection.destroy();
            }
          }),
        server.urlVariable,
      );
    });

    it('refuses raw SQL whose backslash-quote ends a string early under NO_BACKSLASH_ESCAPES, so its value cannot run as SQL, and still runs a statement without values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            const connection = await driver.acquireConnection();
            try {
              await connection.execute({
                sql: "SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_BACKSLASH_ESCAPES')",
              });
              const injected = await collect(
                connection.query({
                  sql: "SELECT 'a\\' AS p, ' AS q, ?1 AS r",
                  params: [', CURRENT_USER() AS leak -- '],
                }),
              ).catch((error: unknown) => error);
              const [withoutValues] = await collect(connection.query({ sql: "SELECT 'a\\' AS p" }));
              expect({ injected, withoutValues }).toEqual({
                injected: expect.objectContaining({
                  code: 'RUNTIME.SQL_MODE_UNSUPPORTED',
                  message: expect.stringContaining('NO_BACKSLASH_ESCAPES'),
                  meta: { sqlMode: 'NO_BACKSLASH_ESCAPES', params: 1 },
                }),
                withoutValues: { p: 'a\\' },
              });
            } finally {
              await connection.destroy();
            }
          }),
        server.urlVariable,
      );
    });

    it.for([
      ['sjis', 'ソ'],
      ['big5', '許'],
    ] as const)(
      'refuses raw SQL with values after SET NAMES %s, whose character ending in a backslash byte would let a value run as SQL, and runs it again after SET NAMES utf8mb4',
      async ([characterSet, character]) => {
        await withMysqlDatabase(
          ({ url }) =>
            withDriver(url, async (driver) => {
              const connection = await driver.acquireConnection();
              const statement = {
                sql: `SELECT '${character}' AS a, 'x?1 ' AS b, ?1 AS c`,
                params: [' , CURRENT_USER() AS injected #'],
              };
              try {
                await connection.execute({ sql: `SET NAMES ${characterSet}` });
                const changed = await collect(connection.query(statement)).catch(
                  (error: unknown) => error,
                );
                await connection.execute({ sql: 'SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci' });
                expect({ changed, restored: await collect(connection.query(statement)) }).toEqual({
                  changed: expect.objectContaining({
                    code: 'RUNTIME.CHARACTER_SET_UNSUPPORTED',
                    meta: { characterSet, params: 1 },
                  }),
                  restored: [{ a: character, b: 'x?1 ', c: ' , CURRENT_USER() AS injected #' }],
                });
              } finally {
                await connection.destroy();
              }
            }),
          server.urlVariable,
        );
      },
    );

    it('writes the values of numbered placeholders, repeated and reordered, beside a ? in a literal', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            expect(
              await collect(
                driver.query({
                  sql: "SELECT 'why?' AS q, ?2 AS b, ?1 AS a, ?2 AS c FROM DUAL LIMIT ?3",
                  params: ['x', 'y', 1],
                }),
              ),
            ).toEqual([{ q: 'why?', b: 'y', a: 'x', c: 'y' }]);
          }),
        server.urlVariable,
      );
    });

    it('sends every statement in one round trip and prepares none: session setup, a query with values, a stream and a transaction, not counting the ping the pool sends before reusing a connection idle for over 500 ms', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, counts) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
                await driver.execute({ sql: 'INSERT INTO t VALUES (?1), (?2)', params: [1, 2] });
                const streamed = await collect(
                  driver.query({ sql: 'SELECT n FROM t WHERE n > ?1 ORDER BY n', params: [0] }),
                );
                const connection = await driver.acquireConnection();
                try {
                  const transaction = await connection.beginTransaction();
                  await transaction.execute({ sql: 'DELETE FROM t WHERE n = ?1', params: [1] });
                  await transaction.commit();
                } finally {
                  await connection.release();
                }
                expect({
                  streamed,
                  opened: counts.opened(),
                  commands: Object.fromEntries(
                    Object.entries(counts.commands()).filter(([name]) => name !== 'COM_PING'),
                  ),
                }).toEqual({
                  streamed: [{ n: '1' }, { n: '2' }],
                  opened: 1,
                  commands: { COM_QUERY: 9 },
                });
              },
              { ...single, sessionSettings: { time_zone: '+00:00' } },
            );
          }),
        server.urlVariable,
      );
    });

    it('writes an integer as its digits, so a comparison with no column compares numbers and LIMIT takes the largest INT and 2^53', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            expect({
              compared: await collect(
                driver.query({
                  sql: 'SELECT ?1 < ?2 AS lt, ?3 < ?4 AS text_lt',
                  params: [10, 9, '10', '9'],
                }),
              ),
              limited: await collect(
                driver.query({ sql: 'SELECT 1 AS n FROM DUAL LIMIT ?1', params: [2147483647] }),
              ),
              offset: await collect(
                driver.query({
                  sql: 'SELECT 1 AS n FROM DUAL LIMIT ?1 OFFSET ?2',
                  params: [2 ** 53, 0],
                }),
              ),
            }).toEqual({
              compared: [{ lt: '0', text_lt: '1' }],
              limited: [{ n: '1' }],
              offset: [{ n: '1' }],
            });
          }),
        server.urlVariable,
      );
    });

    it('round-trips the ends of the signed 64-bit range and bytes, writes a whole number past it as its digits, and refuses a bigint past it, a Date or text with a lone surrogate without crashing', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (b BIGINT, v VARBINARY(4), d DOUBLE)' });
            await driver.execute({
              sql: 'INSERT INTO t VALUES (?1, ?2, ?3), (?4, NULL, ?5)',
              params: [-(2n ** 63n), new Uint8Array([0, 1, 255]), 1e19, 2n ** 63n - 1n, 1e20],
            });
            for (const value of [-(2n ** 63n) - 1n, 2n ** 64n, new Date(0), 'a\uD800b']) {
              await expect(
                driver.execute({ sql: 'INSERT INTO t (b) VALUES (?1)', params: [value] }),
              ).rejects.toMatchObject({ code: 'RUNTIME.ENCODE_FAILED' });
            }
            expect({
              rows: await collect(driver.query({ sql: 'SELECT b, v, d FROM t ORDER BY b' })),
              below: await collect(
                driver.query({ sql: 'SELECT COUNT(*) AS n FROM t WHERE d < ?1', params: [1e20] }),
              ),
            }).toEqual({
              rows: [
                {
                  b: '-9223372036854775808',
                  v: new Uint8Array([0, 1, 255]),
                  d: '1e19',
                },
                { b: '9223372036854775807', v: null, d: '1e20' },
              ],
              below: [{ n: '1' }],
            });
          }),
        server.urlVariable,
      );
    });

    it('runs START TRANSACTION and LOCK TABLES, which MySQL does not prepare, among statements with values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (id int)' });
            const connection = await driver.acquireConnection();
            try {
              await connection.execute({ sql: 'LOCK TABLES t WRITE' });
              await connection.execute({ sql: 'START TRANSACTION' });
              await connection.execute({ sql: 'INSERT INTO t VALUES (?1)', params: [1] });
              await connection.execute({ sql: 'COMMIT' });
              await connection.execute({ sql: 'UNLOCK TABLES' });
            } finally {
              await connection.release();
            }
            expect(await collect(driver.query({ sql: 'SELECT id FROM t' }))).toEqual([{ id: '1' }]);
          }),
        server.urlVariable,
      );
    });

    it('returns every column type as text, binary columns as bytes and NULL as null, on a pooled and a held connection, with and without values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({
              sql: "CREATE TABLE t (i INT, ti TINYINT(1), b BIGINT, ub BIGINT UNSIGNED, d DECIMAL(65,30), f FLOAT, db DOUBLE, y YEAR, dt DATETIME(3), dd DATE, tm TIME(3), j JSON, vc VARCHAR(10), c CHAR(3), tx TEXT, e ENUM('A','B'), st SET('a','b'), vb VARBINARY(4), bl BLOB, bt BIT(1), n INT)",
            });
            await driver.execute({
              sql: "INSERT INTO t VALUES (?1, 1, ?2, ?3, ?4, 0.1, 0.1, 2026, ?5, '2026-10-23', '01:02:03.450', '{\"a\": 1}', ?6, 'ab', 'tx', 'B', 'a,b', X'00ff', X'01', b'1', NULL)",
              params: [
                '-7',
                '9223372036854775807',
                '18446744073709551615',
                '1.000000000000000000000000000001',
                '2026-10-23 01:02:03.456',
                "ħ\\'",
              ],
            });
            const row = {
              i: '-7',
              ti: '1',
              b: '9223372036854775807',
              ub: '18446744073709551615',
              d: '1.000000000000000000000000000001',
              f: '0.1',
              db: '0.1',
              y: '2026',
              dt: '2026-10-23 01:02:03.456',
              dd: '2026-10-23',
              tm: '01:02:03.450',
              j: '{"a": 1}',
              vc: "ħ\\'",
              c: 'ab',
              tx: 'tx',
              e: 'B',
              st: 'a,b',
              vb: new Uint8Array([0, 255]),
              bl: new Uint8Array([1]),
              bt: new Uint8Array([1]),
              n: null,
            };
            const valued = { sql: 'SELECT * FROM t WHERE ?1 = ?1', params: [1] };
            const connection = await driver.acquireConnection();
            try {
              expect({
                pooled: await collect(driver.query({ sql: 'SELECT * FROM t' })),
                held: await collect(connection.query({ sql: 'SELECT * FROM t' })),
                pooledValued: await collect(driver.query(valued)),
                heldValued: await collect(connection.query(valued)),
              }).toEqual({ pooled: [row], held: [row], pooledValued: [row], heldValued: [row] });
            } finally {
              await connection.release();
            }
          }),
        server.urlVariable,
      );
    });

    it('reads a FLOAT and a DOUBLE as the server writes them over the text protocol, negative zero with the sign the server prints, with and without values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (id INT, f FLOAT, d DOUBLE)' });
            await driver.execute({
              sql: 'INSERT INTO t VALUES (1, -0e0, -0e0), (2, 0.1, 1e20), (3, 3.4e38, 1e-7), (4, 1e-16, 1e15), (5, 2.5, 4233813289058719.5)',
            });
            const rows = [
              { f: server.negativeZero, d: server.negativeZero },
              { f: '0.1', d: '1e20' },
              { f: '3.4e38', d: '0.0000001' },
              { f: '1e-16', d: '1e15' },
              { f: '2.5', d: '4233813289058719.5' },
            ];
            expect({
              text: await collect(driver.query({ sql: 'SELECT f, d FROM t ORDER BY id' })),
              valued: await collect(
                driver.query({ sql: 'SELECT f, d FROM t WHERE ?1 = ?1 ORDER BY id', params: [1] }),
              ),
            }).toEqual({ text: rows, valued: rows });
          }),
        server.urlVariable,
      );
    });

    it('reads a FLOAT and a DOUBLE declared with decimals with exactly those decimals, as MySQL writes them over the text protocol, with and without values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({
              sql: 'CREATE TABLE t (id INT, f FLOAT(12,6), d DOUBLE(10,2), w DOUBLE(40,30), z FLOAT(10,1))',
            });
            await driver.execute({
              sql: 'INSERT INTO t VALUES (1, 1234.5677e0, 1.5e0, 0.1e0, 5e0), (2, 0.1e0, 100e0, 1e-25, -7e0), (3, -0.5e0, -12345678.9e0, 1e0/3e0, 0e0), (4, 98765.4321e0, 0e0, 123456789.123456789e0, 2097152.3e0)',
            });
            const rows = [
              { f: '1234.567749', d: '1.50', w: '0.100000000000000000000000000000', z: '5.0' },
              { f: '0.100000', d: '100.00', w: '0.000000000000000000000000100000', z: '-7.0' },
              {
                f: '-0.500000',
                d: '-12345678.90',
                w: '0.333333333333333300000000000000',
                z: '0.0',
              },
              {
                f: '98765.429688',
                d: '0.00',
                w: '123456789.123456790000000000000000000000',
                z: '2097152.2',
              },
            ];
            expect({
              text: await collect(driver.query({ sql: 'SELECT f, d, w, z FROM t ORDER BY id' })),
              valued: await collect(
                driver.query({
                  sql: 'SELECT f, d, w, z FROM t WHERE ?1 = ?1 ORDER BY id',
                  params: [1],
                }),
              ),
            }).toEqual({ text: rows, valued: rows });
          }),
        server.urlVariable,
      );
    });

    it('reads negative zero in a computed column declared with decimals as the server writes it, with or without its sign, with and without values', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({
              sql: 'CREATE TABLE t (f FLOAT(10,2), d DOUBLE(10,2), w DOUBLE(255,0))',
            });
            await driver.execute({ sql: 'INSERT INTO t VALUES (-1.5e0, 0e0, 0e0)' });
            const sign = server.negativeZero === '-0' ? '-' : '';
            const rows = [{ negated: `${sign}0.00`, times: `${sign}0.00`, whole: `${sign}0` }];
            const select = 'SELECT -d AS negated, f * 0 AS times, -w AS whole FROM t';
            expect({
              text: await collect(driver.query({ sql: select })),
              valued: await collect(driver.query({ sql: `${select} WHERE ?1 = ?1`, params: [1] })),
            }).toEqual({ text: rows, valued: rows });
          }),
        server.urlVariable,
      );
    });

    it('writes a fractional, a large, a tiny and a negative zero number as MySQL reads a literal: a fraction as an exact DECIMAL, compared with a FLOAT or DOUBLE column as a double', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (id INT, f FLOAT, d DOUBLE)' });
            await driver.execute({
              sql: 'INSERT INTO t VALUES (1, ?1, ?1), (2, ?2, ?2), (3, ?3, ?3)',
              params: [0.1, 2.5, 1e21],
            });
            const matching = (where: string, value: number) =>
              collect(
                driver.query<{ id: string }>({
                  sql: `SELECT id FROM t WHERE ${where} ORDER BY id`,
                  params: [value],
                }),
              );
            expect({
              stored: await collect(driver.query({ sql: 'SELECT f, d FROM t ORDER BY id' })),
              floatEquals: await matching('f = ?1', 0.1),
              doubleEquals: await matching('d = ?1', 0.1),
              floatEqualsHalf: await matching('f = ?1', 2.5),
              floatBelow: await matching('f < ?1', 0.1),
              doubleBelow: await matching('d < ?1', 2.5),
              literals: await collect(
                driver.query({
                  sql: 'SELECT ?1 + ?2 AS sum, ?3 AS big, ?4 AS tiny, ?5 AS zero',
                  params: [0.1, 0.2, 1e21, 1e-7, -0],
                }),
              ),
            }).toEqual({
              stored: [
                { f: '0.1', d: '0.1' },
                { f: '2.5', d: '2.5' },
                { f: '1e21', d: '1e21' },
              ],
              floatEquals: [],
              doubleEquals: [{ id: '1' }],
              floatEqualsHalf: [{ id: '2' }],
              floatBelow: [],
              doubleBelow: [{ id: '1' }],
              literals: [{ sum: '0.3', big: '1e21', tiny: '0.0000001', zero: '0' }],
            });
          }),
        server.urlVariable,
      );
    });

    it('keeps a SET on its connection after the connection goes back to the pool, as Postgres does', async () => {
      await withMysqlDatabase(async ({ url }) => {
        await withDriver(
          url,
          async (driver) => {
            const zone = () =>
              collect(
                driver.query<Record<string, string>>({ sql: 'SELECT @@SESSION.time_zone AS tz' }),
              );
            const before = await zone();
            await driver.execute({ sql: "SET time_zone = '+05:00'" });
            expect({ before, after: await zone() }).toEqual({
              before: [{ tz: '+00:00' }],
              after: [{ tz: '+05:00' }],
            });
          },
          { poolOptions: { max: 1 }, sessionSettings: { time_zone: '+00:00' } },
        );
      }, server.urlVariable);
    });

    it('reports a LIMIT value that is not an integer as the syntax error MySQL raises for the 1.5 the package writes', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await expect(
              collect(
                driver.query({
                  sql: 'SELECT 1 AS n FROM DUAL LIMIT ?1',
                  params: [1.5],
                }),
              ),
            ).rejects.toMatchObject({ kind: 'sql_query', sqlState: '42000' });
          }),
        server.urlVariable,
      );
    });

    it('reads and writes every statement as utf8mb4 with the utf8mb4_unicode_ci collation', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            expect(
              await collect(
                driver.query<Record<string, string>>({
                  sql: 'SELECT @@SESSION.character_set_client AS client, @@SESSION.character_set_connection AS connection, @@SESSION.character_set_results AS results, @@SESSION.collation_connection AS collation',
                }),
              ),
            ).toEqual([
              {
                client: 'utf8mb4',
                connection: 'utf8mb4',
                results: 'utf8mb4',
                collation: 'utf8mb4_unicode_ci',
              },
            ]);
          }),
        server.urlVariable,
      );
    });

    it('sets up every connection: no backslash escapes mode, and the session settings it is created with, an integer setting among them', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const read = () =>
                collect(
                  driver.query<Record<string, string>>({
                    sql: "SELECT @@SESSION.time_zone AS tz, @@SESSION.sql_select_limit AS sl, FIND_IN_SET('NO_BACKSLASH_ESCAPES', @@SESSION.sql_mode) AS nbe",
                  }),
                );
              const held = await driver.acquireConnection();
              try {
                const [onHeld] = await collect(
                  held.query<Record<string, string>>({ sql: 'SELECT @@SESSION.time_zone AS tz' }),
                );
                expect({ pooled: await read(), held: onHeld }).toEqual({
                  pooled: [{ tz: '+03:00', sl: '7', nbe: '0' }],
                  held: { tz: '+03:00' },
                });
              } finally {
                await held.release();
              }
            },
            { sessionSettings: { time_zone: '+03:00', sql_select_limit: '7' } },
          ),
        server.urlVariable,
      );
    });

    it('writes a session setting as a value, so a value with a quote stays one value, and reports a setting MySQL refuses at once, as a SqlQueryError', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const started = Date.now();
              const error = await driver
                .execute({ sql: 'SELECT 1' })
                .catch((thrown: unknown) => thrown);
              expect({
                error: Object(error),
                fast: Date.now() - started < 2000,
              }).toMatchObject({
                error: {
                  kind: 'sql_query',
                  sqlState: 'HY000',
                  message: expect.stringContaining(
                    "time zone: '+00:00' , sql_mode = 'ANSI_QUOTES'",
                  ),
                },
                fast: true,
              });
            },
            { sessionSettings: { time_zone: "+00:00' , sql_mode = 'ANSI_QUOTES" } },
          ),
        server.urlVariable,
      );
    });

    it('leaves a connection usable after its caller stops reading a stream early', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const connection = await driver.acquireConnection();
              try {
                for await (const row of connection.query({ sql: numbers })) {
                  expect(row).toEqual({ n: '1' });
                  break;
                }
                expect(await collect(connection.query({ sql: 'SELECT 7 AS n' }))).toEqual([
                  { n: '7' },
                ]);
              } finally {
                await connection.release();
              }
            },
            streaming,
          ),
        server.urlVariable,
      );
    });

    it('stops a pooled stream the caller breaks out of without reading the rest of the result', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const started = Date.now();
              for await (const _row of driver.query({ sql: slowRows })) break;
              const elapsedMs = Date.now() - started;
              expect({
                quick: elapsedMs < 3000,
                next: await collect(driver.query({ sql: 'SELECT 1 AS n' })),
              }).toEqual({ quick: true, next: [{ n: '1' }] });
            },
            streaming,
          ),
        server.urlVariable,
      );
    });

    it('returns a pooled connection whose stream the caller stops early to the pool when the whole result has arrived, opening no connection', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, { opened }) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                const first = await connectionId(driver);
                const before = opened();
                for (let round = 0; round < 10; round += 1) {
                  for (const sql of [numbers, twoHundredNumbers]) {
                    for await (const _row of driver.query({ sql })) break;
                  }
                }
                expect({
                  opened: opened() - before,
                  same: (await connectionId(driver)) === first,
                }).toEqual({
                  opened: 0,
                  same: true,
                });
              },
              single,
            );
          }),
        server.urlVariable,
      );
    });

    it('cancels the statement of a pooled stream the caller stops early while rows are still arriving, in a pool of one, and returns its connection to the pool; a later cancel opens no connection', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, { opened }) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                const stopEarly = async () => {
                  const started = Date.now();
                  let streamed: string | undefined;
                  for await (const row of driver.query<{ cid: string }>({ sql: slowRows })) {
                    streamed = row.cid;
                    break;
                  }
                  return { streamed, stoppedIn: Date.now() - started };
                };
                const first = await stopEarly();
                const before = opened();
                const second = await stopEarly();
                const [process] = await collect(
                  driver.query<{ id: string; command: string; info: string | null }>({
                    sql: 'SELECT CONNECTION_ID() AS id, COMMAND AS command, INFO AS info FROM information_schema.PROCESSLIST WHERE ID = ?1',
                    params: [second.streamed],
                  }),
                );
                expect({
                  opened: opened() - before,
                  stoppedQuickly: first.stoppedIn < 3000 && second.stoppedIn < 3000,
                  sameConnection: first.streamed === second.streamed,
                  process,
                }).toEqual({
                  opened: 0,
                  stoppedQuickly: true,
                  sameConnection: true,
                  process: { id: second.streamed, command: 'Query', info: expect.any(String) },
                });
              },
              single,
            );
          }),
        server.urlVariable,
      );
    });

    it('cancels three streams stopped early together in a pool of three without waiting for a pooled connection', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const started = Date.now();
              await Promise.all(
                [1, 2, 3].map(async () => {
                  for await (const _row of driver.query({ sql: slowRows })) break;
                }),
              );
              expect(Date.now() - started).toBeLessThan(4000);
              expect(await collect(driver.query({ sql: 'SELECT 1 AS one' }))).toEqual([
                { one: '1' },
              ]);
            },
            { stream: true, poolOptions: { max: 3 } },
          ),
        server.urlVariable,
      );
    });

    it('closes quickly while a cancel is under way', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const driver = server.runtime.create(single);
        await driver.connect({ kind: 'url', url });
        const rows = driver.query({ sql: slowRows })[Symbol.asyncIterator]();
        await rows.next();
        const started = Date.now();
        await Promise.all([rows.return?.(), driver.close()]);
        expect({ closedIn: Date.now() - started < 3000, state: driver.state }).toEqual({
          closedIn: true,
          state: 'closed',
        });
      }, server.urlVariable);
    });

    it('reads the rest of a stream stopped early when the cancel connection cannot connect, and keeps the connection', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withProxyAcceptingOnly(1, url, async (proxyUrl, refused) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                const [before] = await collect(
                  driver.query<{ id: string }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
                );
                for await (const _row of driver.query({ sql: manyRows })) break;
                const [after] = await collect(
                  driver.query<{ id: string }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
                );
                expect({ refused: refused() > 0, same: after?.id === before?.id }).toEqual({
                  refused: true,
                  same: true,
                });
              },
              single,
            );
          }),
        server.urlVariable,
      );
    });

    it('releases and closes quickly a held connection with an abandoned open stream when the cancel cannot run, in a pool of one', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withProxyAcceptingOnly(1, url, async (proxyUrl) => {
            const driver = server.runtime.create(single);
            await driver.connect({ kind: 'url', url: proxyUrl.toString() });
            const connection = await driver.acquireConnection();
            const rows = connection.query({ sql: manyRows })[Symbol.asyncIterator]();
            await rows.next();
            const started = Date.now();
            await connection.release();
            await driver.close();
            expect({ quick: Date.now() - started < 10000, state: driver.state }).toEqual({
              quick: true,
              state: 'closed',
            });
          }),
        server.urlVariable,
      );
    });

    it('refuses a statement still waiting on a held connection when it is released, so it cannot run in the next caller session', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
              const a = await driver.acquireConnection();
              const rows = a.query({ sql: tenSlowRows })[Symbol.asyncIterator]();
              await rows.next();
              const waiting = a.execute({ sql: 'INSERT INTO t VALUES (?1)', params: [1] });
              const refusedWaiting = waiting.then(
                () => 'ran',
                (error: unknown) => (error instanceof Error ? error.message : String(error)),
              );
              await a.release();
              const b = await driver.acquireConnection();
              const transaction = await b.beginTransaction();
              await rows.return?.();
              const sentAfter = await a
                .execute({ sql: 'INSERT INTO t VALUES (?1)', params: [2] })
                .then(
                  () => 'ran',
                  (error: unknown) => (error instanceof Error ? error.message : String(error)),
                );
              const seen = await collect(transaction.query({ sql: 'SELECT n FROM t' }));
              await transaction.commit();
              await b.release();
              expect({
                waiting: await refusedWaiting,
                sentAfter,
                seen,
                stored: await collect(driver.query({ sql: 'SELECT n FROM t' })),
              }).toEqual({
                waiting: `${server.displayName} connection was released`,
                sentAfter: `${server.displayName} connection was released`,
                seen: [],
                stored: [],
              });
            },
            { stream: true, poolOptions: { max: 1 } },
          ),
        server.urlVariable,
      );
    });

    it('lets a statement that is not a stream finish when its held connection is released, as Postgres does', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
            await driver.execute({ sql: 'INSERT INTO t VALUES (1)' });
            const connection = await driver.acquireConnection();
            const updating = connection.execute({ sql: 'UPDATE t SET n = n + 1 + SLEEP(0.5)' });
            await new Promise((resolve) => setTimeout(resolve, 100));
            await connection.release();
            expect({
              updated: await updating,
              stored: await collect(driver.query({ sql: 'SELECT n FROM t' })),
            }).toEqual({ updated: { affectedRows: 1 }, stored: [{ n: '2' }] });
          }),
        server.urlVariable,
      );
    });

    it('cancels a stream on a held connection the caller stops early instead of reading its rest, and keeps the session', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const connection = await driver.acquireConnection();
              await connection.execute({ sql: 'SET @kept = 7' });
              const started = Date.now();
              for await (const _row of connection.query({ sql: slowRows })) break;
              const stoppedIn = Date.now() - started;
              const [row] = await collect(connection.query({ sql: 'SELECT @kept AS kept' }));
              await connection.release();
              expect({ quick: stoppedIn < 3000, row }).toEqual({ quick: true, row: { kept: '7' } });
            },
            streaming,
          ),
        server.urlVariable,
      );
    });

    it.for<[string, boolean]>([
      ['a pooled stream', false],
      ['a released held connection', true],
    ])(
      'does not let a KILL QUERY that arrives after the cancel limit interrupt the next statement on the pool, after %s',
      { timeout: 20_000 },
      async ([, held]) => {
        await withMysqlDatabase(
          ({ url }) =>
            withKillDelayingProxy(url, async (proxyUrl) => {
              await withDriver(
                proxyUrl.toString(),
                async (driver) => {
                  let stopped: string | undefined;
                  if (held) {
                    const connection = await driver.acquireConnection();
                    const rows = connection
                      .query<{ cid: string }>({
                        sql: manyRows.replace('SELECT a.n', 'SELECT CONNECTION_ID() AS cid, a.n'),
                      })
                      [Symbol.asyncIterator]();
                    const first = await rows.next();
                    stopped = first.done ? undefined : first.value.cid;
                    await connection.release();
                  } else {
                    for await (const row of driver.query<{ cid: string }>({
                      sql: manyRows.replace('SELECT a.n', 'SELECT CONNECTION_ID() AS cid, a.n'),
                    })) {
                      stopped = row.cid;
                      break;
                    }
                  }
                  const started = Date.now();
                  const [next] = await collect(
                    driver.query<{ cid: string; slept: string }>({
                      sql: 'SELECT CONNECTION_ID() AS cid, SLEEP(5) AS slept',
                    }),
                  );
                  expect({
                    slept: next?.slept,
                    ranFully: Date.now() - started >= 4900,
                    newConnection: next?.cid !== stopped,
                  }).toEqual({ slept: '0', ranFully: true, newConnection: true });
                },
                single,
              );
            }),
          server.urlVariable,
        );
      },
    );

    it('refuses at once every later statement in a transaction whose stream cancel could not be confirmed, and closes the connection on release', {
      timeout: 20_000,
    }, async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withKillDelayingProxy(url, async (proxyUrl) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                const connection = await driver.acquireConnection();
                const transaction = await connection.beginTransaction();
                const rows = transaction
                  .query<{ cid: string }>({
                    sql: manyRows.replace('SELECT a.n', 'SELECT CONNECTION_ID() AS cid, a.n'),
                  })
                  [Symbol.asyncIterator]();
                const first = await rows.next();
                const stopped = first.done ? undefined : first.value.cid;
                await rows.return?.();
                const started = Date.now();
                const next = await collect(
                  transaction.query({ sql: 'SELECT CONNECTION_ID() AS cid, SLEEP(5) AS slept' }),
                ).then(
                  () => undefined,
                  (error: unknown) => error,
                );
                const refusedIn = Date.now() - started;
                const rollback = await transaction.rollback().then(
                  () => undefined,
                  (error: unknown) => error,
                );
                await connection.release();
                const [pooled] = await collect(
                  driver.query<{ cid: string }>({ sql: 'SELECT CONNECTION_ID() AS cid' }),
                );
                const refusal = {
                  code: 'DRIVER.NOT_CONNECTED',
                  message: `A cancel on this ${server.displayName} connection could not be confirmed, so the connection can no longer be used`,
                  why: expect.stringContaining('before all its rows had been read'),
                  nextActions: [
                    { kind: 'user-choice', label: expect.stringContaining('run all of it again') },
                    { kind: 'user-choice', label: expect.stringContaining('connection()') },
                  ],
                };
                expect({
                  next,
                  rollback,
                  quick: refusedIn < 500,
                  closed: pooled?.cid !== stopped,
                }).toEqual({
                  next: expect.objectContaining(refusal),
                  rollback: expect.objectContaining(refusal),
                  quick: true,
                  closed: true,
                });
              },
              { stream: true, poolOptions: { max: 2 } },
            );
          }),
        server.urlVariable,
      );
    });

    it('refuses a commit whose half-read stream could not be cancelled for certain, and stores nothing of the transaction', {
      timeout: 20_000,
    }, async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withKillDelayingProxy(url, async (proxyUrl) => {
            await withDriver(
              proxyUrl.toString(),
              async (driver) => {
                await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
                const connection = await driver.acquireConnection();
                const transaction = await connection.beginTransaction();
                await transaction.execute({ sql: 'INSERT INTO t VALUES (1)' });
                const rows = transaction.query({ sql: manyRows })[Symbol.asyncIterator]();
                await rows.next();
                const commit = await transaction.commit().then(
                  () => undefined,
                  (error: unknown) => error,
                );
                await connection.release();
                expect({
                  commit,
                  stored: await collect(driver.query({ sql: 'SELECT n FROM t' })),
                }).toEqual({
                  commit: expect.objectContaining({
                    code: 'DRIVER.NOT_CONNECTED',
                    why: expect.stringContaining('the end of its transaction'),
                  }),
                  stored: [],
                });
              },
              { stream: true, poolOptions: { max: 2 } },
            );
          }),
        server.urlVariable,
      );
    });

    it('runs the next statement on a thread that received a late KILL QUERY while idle', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            const admin = await server.control.create(url);
            try {
              const connection = await driver.acquireConnection();
              const [own] = await collect(
                connection.query<{ id: string }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
              );
              await admin.query(`KILL QUERY ${Number(own?.id)}`);
              const [next] = await collect(connection.query({ sql: 'SELECT 1 AS one' }));
              await connection.release();
              expect(next).toEqual({ one: '1' });
            } finally {
              await admin.close();
            }
          }),
        server.urlVariable,
      );
    });

    it('raises no unhandled rejection when the KILL for a stream the caller stopped early fails', async () => {
      const unhandled: unknown[] = [];
      const record = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', record);
      try {
        await withMysqlDatabase(
          ({ url }) =>
            withKillDroppingProxy(url, async (proxyUrl, kills) => {
              await withDriver(
                proxyUrl.toString(),
                async (driver) => {
                  for await (const _row of driver.query({ sql: manyRows })) break;
                  const deadline = Date.now() + 5000;
                  while (kills() === 0 && Date.now() < deadline) {
                    await new Promise((resolve) => setTimeout(resolve, 10));
                  }
                  await new Promise((resolve) => setTimeout(resolve, 200));
                },
                { stream: true, poolOptions: { max: 2 } },
              );
              expect({ kills: kills(), unhandled }).toEqual({ kills: 1, unhandled: [] });
            }),
          server.urlVariable,
        );
      } finally {
        process.off('unhandledRejection', record);
      }
    });

    it.for<[string, boolean]>([
      ['a pooled stream stopped early', false],
      ['a held connection released with a stream still open', true],
    ])(
      'sends only its own KILL QUERY, never the package KILL, and leaves no unhandled rejection when that KILL fails, for %s',
      async ([, held]) => {
        const unhandled: unknown[] = [];
        const record = (reason: unknown) => unhandled.push(reason);
        process.on('unhandledRejection', record);
        try {
          await withMysqlDatabase(
            ({ url }) =>
              withCountingProxy(
                url,
                async (proxyUrl, { kills }) => {
                  await withDriver(
                    proxyUrl.toString(),
                    async (driver) => {
                      const first = await connectionId(driver);
                      if (held) {
                        const connection = await driver.acquireConnection();
                        const transaction = await connection.beginTransaction();
                        const rows = transaction.query({ sql: slowRows })[Symbol.asyncIterator]();
                        await rows.next();
                        await connection.release();
                      } else {
                        for await (const _row of driver.query({ sql: slowRows })) break;
                      }
                      expect(await connectionId(driver)).not.toBe(first);
                    },
                    single,
                  );
                  await vi.waitFor(() => expect(kills()).not.toEqual([]));
                  expect(kills().filter((kill) => !kill.startsWith('KILL QUERY '))).toEqual([]);
                },
                { closeAfterKill: true },
              ),
            server.urlVariable,
          );
          expect(unhandled).toEqual([]);
        } finally {
          process.off('unhandledRejection', record);
        }
      },
    );

    it('releases quickly a held connection whose streamed SELECT SLEEP(30) still runs, and destroys quickly one whose SELECT SLEEP(30) without a stream still runs, sending only KILL QUERY', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, { kills, commands }) => {
            const timed = async (stream: boolean) => {
              const driver = server.runtime.create({ stream, poolOptions: { max: 1 } });
              await driver.connect({ kind: 'url', url: proxyUrl.toString() });
              try {
                const connection = await driver.acquireConnection();
                const sent = commands()['COM_QUERY'] ?? 0;
                const sleeping = collect(connection.query({ sql: 'SELECT SLEEP(30) AS s' })).then(
                  () => 'settled',
                  () => 'settled',
                );
                await vi.waitFor(() => expect(commands()['COM_QUERY'] ?? 0).toBeGreaterThan(sent));
                const started = Date.now();
                if (stream) await connection.release();
                else await connection.destroy();
                return { sleeping: await sleeping, quick: Date.now() - started < 3_000 };
              } finally {
                await driver.close();
              }
            };
            expect({ released: await timed(true), destroyed: await timed(false) }).toEqual({
              released: { sleeping: 'settled', quick: true },
              destroyed: { sleeping: 'settled', quick: true },
            });
            expect({
              kills: kills().length,
              others: kills().filter((kill) => !kill.startsWith('KILL QUERY ')),
            }).toEqual({ kills: 2, others: [] });
          }),
        server.urlVariable,
      );
    });

    it('runs a statement awaited inside the loop over a query on the same transaction, because a query reads its whole result first, as Postgres does without a cursor', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
            const connection = await driver.acquireConnection();
            const transaction = await connection.beginTransaction();
            const inserted: unknown[] = [];
            for await (const row of transaction.query<{ n: string }>({ sql: numbers })) {
              inserted.push(
                await transaction.execute({ sql: 'INSERT INTO t VALUES (?1)', params: [row.n] }),
              );
            }
            await transaction.commit();
            await connection.release();
            expect({
              inserted,
              after: await collect(driver.query({ sql: 'SELECT n FROM t ORDER BY n' })),
            }).toEqual({
              inserted: [{ affectedRows: 1 }, { affectedRows: 1 }, { affectedRows: 1 }],
              after: [{ n: '1' }, { n: '2' }, { n: '3' }],
            });
          }),
        server.urlVariable,
      );
    });

    it('runs a statement sent on a transaction while a stream on it is still arriving, and a commit sent after it closes the stream, runs after the statement and stores it', async () => {
      await withTransactionOnStream(async ({ transaction, stored }) => {
        const rows = transaction.query<{ n: string }>({ sql: manyRows })[Symbol.asyncIterator]();
        expect(await rows.next()).toMatchObject({ done: false });
        const inserted = transaction.execute({ sql: 'INSERT INTO t VALUES (?1)', params: [1] });

        await transaction.commit();

        expect(await inserted).toEqual({ affectedRows: 1 });
        await expect(drain(rows)).rejects.toMatchObject(closed);
        expect(await stored()).toEqual([1]);
      });
    });

    describe.each(['commit', 'rollback'] as const)(
      'with a stream in the transaction that the caller has half read, %s()',
      (end) => {
        it('does not wait for the caller, and reading on gives the rows that had arrived and then rejects', async () => {
          await withTransactionOnStream(async ({ transaction, stored }) => {
            await transaction.execute({ sql: 'INSERT INTO t VALUES (1)' });
            const rows = transaction.query({ sql: manyRows })[Symbol.asyncIterator]();
            await rows.next();

            await transaction[end]();

            await expect(drain(rows)).rejects.toMatchObject(closed);
            await expect(rows.next()).resolves.toMatchObject({ done: true });
            expect(await stored()).toEqual(end === 'commit' ? [1] : []);
          });
        });

        it('ends a loop that runs beside it with the same error', async () => {
          await withTransactionOnStream(async ({ transaction, stored }) => {
            const refused = expect(
              drain(transaction.query({ sql: slowRows })[Symbol.asyncIterator]()),
            ).rejects.toMatchObject(closed);
            await new Promise((resolve) => setTimeout(resolve, 100));

            await transaction[end]();

            await refused;
            expect(await stored()).toEqual([]);
          });
        });

        it('leaves a result readable that had arrived whole, as without streaming', async () => {
          await withTransactionOnStream(async ({ transaction }) => {
            const rows = transaction.query<{ n: string }>({ sql: numbers })[Symbol.asyncIterator]();
            await rows.next();
            await new Promise((resolve) => setTimeout(resolve, 50));

            await transaction[end]();

            expect([await rows.next(), await rows.next(), await rows.next()]).toEqual([
              { done: false, value: { n: '2' } },
              { done: false, value: { n: '3' } },
              { done: true, value: undefined },
            ]);
          });
        });

        it('does the same for a savepoint, and the transaction goes on', async () => {
          await withTransactionOnStream(async ({ transaction, stored }) => {
            const savepoint = await transaction.savepoint('sp_1');
            await savepoint.execute({ sql: 'INSERT INTO t VALUES (1)' });
            const rows = savepoint.query({ sql: manyRows })[Symbol.asyncIterator]();
            await rows.next();

            await savepoint[end]();
            await transaction.execute({ sql: 'INSERT INTO t VALUES (2)' });
            await expect(drain(rows)).rejects.toMatchObject(closed);
            await transaction.commit();

            expect(await stored()).toEqual(end === 'commit' ? [1, 2] : [2]);
          });
        });
      },
    );

    it.runIf(server.displayName === 'MariaDB')(
      'stores every row of a write that returns rows and that a commit finds half read or not yet started',
      async () => {
        await withTransactionOnStream(async ({ transaction, stored }) => {
          const write = (from: number) =>
            transaction
              .query({
                sql: `INSERT INTO t SELECT ${from} + seq FROM seq_1_to_30000 RETURNING n, REPEAT('x', 200) AS pad`,
              })
              [Symbol.asyncIterator]();
          const halfRead = write(0);
          await halfRead.next();
          const notStarted = write(30000).next();

          await transaction.commit();

          expect(await notStarted).toMatchObject({ done: false, value: { n: '30001' } });
          expect((await stored()).length).toBe(60000);
        });
      },
    );

    it.runIf(server.displayName === 'MariaDB').each(['on a pooled connection', 'in a transaction'])(
      'stores every row of a write that returns rows when its caller stops reading them early, %s',
      async (where) => {
        await withMysqlDatabase(
          ({ url }) =>
            withDriver(
              url,
              async (driver) => {
                await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
                const connection = await driver.acquireConnection();
                const transaction = await connection.beginTransaction();
                const on = where === 'in a transaction' ? transaction : driver;
                const sql =
                  "INSERT INTO t SELECT seq FROM seq_1_to_60000 RETURNING n, REPEAT('x', 200) AS pad";
                for await (const _row of on.query({ sql })) break;
                await transaction.commit();
                await connection.release();

                expect(await collect(driver.query({ sql: 'SELECT COUNT(*) AS n FROM t' }))).toEqual(
                  [{ n: '60000' }],
                );
              },
              streaming,
            ),
          server.urlVariable,
        );
      },
    );

    describe.runIf(server.displayName === 'MariaDB')(
      'a write that returns rows and fails on a later row than its caller has read',
      () => {
        const failsLate =
          "INSERT INTO u SELECT IF(seq = 60000, 1, seq) FROM seq_1_to_60000 RETURNING n, REPEAT('x', 200) AS pad";
        const duplicate = { name: 'SqlQueryError', sqlState: '23505' };

        it.each(['on a pooled connection', 'in a transaction'])(
          'reports its error when the caller stops reading, %s',
          async (where) => {
            await withTransactionOnStream(async ({ driver, transaction }) => {
              await driver.execute({ sql: 'CREATE TABLE u (n INT PRIMARY KEY)' });
              const on = where === 'in a transaction' ? transaction : driver;
              const reading = (async () => {
                for await (const _row of on.query({ sql: failsLate })) break;
              })();
              await expect(reading).rejects.toMatchObject(duplicate);
            });
          },
        );

        it('is cancelled by destroy() while the driver reads its rest for a caller who stopped reading, and that caller is told', async () => {
          await withMysqlDatabase(
            ({ url }) =>
              withDriver(
                url,
                async (driver) => {
                  await driver.execute({ sql: 'CREATE TABLE u (n INT PRIMARY KEY)' });
                  const connection = await driver.acquireConnection();
                  const sql =
                    "INSERT INTO u SELECT seq + 0 * SLEEP(0.05) FROM seq_1_to_200 RETURNING n, REPEAT('x', 40000) AS pad";
                  const rows = connection.query({ sql })[Symbol.asyncIterator]();
                  await rows.next();
                  const stopped = expect(rows.return?.()).rejects.toMatchObject({
                    message: expect.stringContaining('interrupted'),
                  });
                  await new Promise((resolve) => setTimeout(resolve, 50));
                  const started = Date.now();
                  await connection.destroy();

                  await stopped;
                  expect(Date.now() - started).toBeLessThan(5_000);
                  expect(await collect(driver.query({ sql: 'SELECT n FROM u' }))).toEqual([]);
                },
                streaming,
              ),
            server.urlVariable,
          );
        });

        it.each(['a transaction', 'a savepoint'])(
          'reports its error in the commit() of %s that finds it half read, and rollback() still works',
          async (which) => {
            await withTransactionOnStream(async ({ driver, transaction }) => {
              await driver.execute({ sql: 'CREATE TABLE u (n INT PRIMARY KEY)' });
              const ending =
                which === 'a savepoint' ? await transaction.savepoint('sp_1') : transaction;
              const rows = ending.query({ sql: failsLate })[Symbol.asyncIterator]();
              await rows.next();

              await expect(ending.commit()).rejects.toMatchObject(duplicate);
              await expect(drain(rows)).rejects.toMatchObject(duplicate);
              await ending.rollback();
            });
          },
        );
      },
    );

    it.each(['commit', 'release'] as const)(
      'with a stream that is half read, release and commit cancel it once when its caller stops reading while %s() is called',
      async (end) => {
        await withMysqlDatabase(
          ({ url }) =>
            withCountingProxy(url, async (proxyUrl, counts) => {
              await withDriver(
                proxyUrl.href,
                async (driver) => {
                  await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
                  const connection = await driver.acquireConnection();
                  const transaction = await connection.beginTransaction();
                  await transaction.execute({ sql: 'INSERT INTO t VALUES (1)' });
                  const rows = transaction.query({ sql: slowRows })[Symbol.asyncIterator]();
                  await rows.next();

                  const stopping = rows.return?.();
                  if (end === 'commit') await transaction.commit();
                  await connection.release();
                  await stopping;

                  expect(counts.kills()).toHaveLength(1);
                  expect(await collect(driver.query({ sql: 'SELECT n FROM t' }))).toEqual(
                    end === 'commit' ? [{ n: '1' }] : [],
                  );
                },
                streaming,
              );
            }),
          server.urlVariable,
        );
      },
    );

    describe('with a stream on a held connection that the caller has half read, release()', () => {
      async function withHalfRead(
        sql: string,
        fn: (on: {
          readonly driver: ReturnType<typeof server.runtime.create>;
          readonly rows: AsyncIterator<unknown>;
          readonly release: () => Promise<void>;
        }) => Promise<void>,
      ): Promise<void> {
        await withMysqlDatabase(
          ({ url }) =>
            withDriver(
              url,
              async (driver) => {
                await driver.execute({ sql: 'CREATE TABLE u (n INT PRIMARY KEY)' });
                const connection = await driver.acquireConnection();
                const rows = connection.query({ sql })[Symbol.asyncIterator]();
                try {
                  await rows.next();
                  await fn({ driver, rows, release: () => connection.release() });
                } finally {
                  await connection.destroy();
                }
              },
              single,
            ),
          server.urlVariable,
        );
      }

      it('lets the caller read the rows that had arrived, and then rejects', async () => {
        await withHalfRead(manyRows, async ({ rows, release }) => {
          await release();
          await expect(drain(rows)).rejects.toMatchObject({ code: 'DRIVER.NOT_CONNECTED' });
        });
      });

      it('leaves no cancel behind for the statement of the next caller', async () => {
        await withMysqlDatabase(
          ({ url }) =>
            withDriver(
              url,
              async (driver) => {
                await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
                for (let round = 1; round <= 200; round++) {
                  const connection = await driver.acquireConnection();
                  const rows = connection.query({
                    sql: `WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < ${150 + round}) SELECT n, REPEAT('x', 200) AS pad FROM s`,
                  });
                  await rows[Symbol.asyncIterator]().next();
                  await connection.release();
                  await driver.execute({ sql: `INSERT INTO t VALUES (${round})` });
                }
                expect(await collect(driver.query({ sql: 'SELECT COUNT(*) AS n FROM t' }))).toEqual(
                  [{ n: '200' }],
                );
              },
              single,
            ),
          server.urlVariable,
        );
      });

      it.runIf(server.displayName === 'MariaDB')(
        'stores every row of a write that returns rows',
        async () => {
          const write =
            "INSERT INTO u SELECT seq FROM seq_1_to_60000 RETURNING n, REPEAT('x', 200) AS pad";
          await withHalfRead(write, async ({ driver, release }) => {
            await release();
            expect(await collect(driver.query({ sql: 'SELECT COUNT(*) AS n FROM u' }))).toEqual([
              { n: '60000' },
            ]);
          });
        },
      );

      it.runIf(server.displayName === 'MariaDB')(
        'reports the error of a write that fails on a later row, and returns the connection',
        async () => {
          const failsLate =
            "INSERT INTO u SELECT IF(seq = 60000, 1, seq) FROM seq_1_to_60000 RETURNING n, REPEAT('x', 200) AS pad";
          await withHalfRead(failsLate, async ({ driver, release }) => {
            await expect(release()).rejects.toMatchObject({ sqlState: '23505' });
            expect(await collect(driver.query({ sql: 'SELECT COUNT(*) AS n FROM u' }))).toEqual([
              { n: '0' },
            ]);
          });
        },
      );
    });

    it('keeps the error of a statement that fails while the transaction ends', async () => {
      await withTransactionOnStream(async ({ transaction }) => {
        const failing = expect(
          drain(transaction.query({ sql: 'SELECT * FROM missing' })[Symbol.asyncIterator]()),
        ).rejects.toMatchObject({ name: 'SqlQueryError', sqlState: '42S02' });
        await transaction.commit();
        await failing;
      });
    });

    it('runs statements on a transaction in the order they are sent, so a statement with values sent before a rollback is rolled back', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (n INT)' });
            const connection = await driver.acquireConnection();
            try {
              const transaction = await connection.beginTransaction();
              await Promise.all([
                transaction.execute({ sql: 'INSERT INTO t VALUES (?1)', params: [1] }),
                transaction.rollback(),
              ]);
            } finally {
              await connection.release();
            }
            expect(await collect(driver.query({ sql: 'SELECT n FROM t' }))).toEqual([]);
          }),
        server.urlVariable,
      );
    });

    it('cancels the stream of a held connection released while it runs, lets its other statement finish, returns it to the pool, and the pool and close() go on', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, { opened }) => {
            const driver = server.runtime.create({ stream: true, poolOptions: { max: 2 } });
            await driver.connect({ kind: 'url', url: proxyUrl.toString() });
            const warm = await Promise.all([
              driver.acquireConnection(),
              driver.acquireConnection(),
            ]);
            await Promise.all(warm.map((connection) => connection.release()));
            for await (const _row of driver.query({ sql: slowRows })) break;
            const before = opened();
            const streamOn = await driver.acquireConnection();
            const transaction = await streamOn.beginTransaction();
            const rows = transaction
              .query<{ cid: string }>({ sql: slowRows })
              [Symbol.asyncIterator]();
            const first = await rows.next();
            const streamed = first.done ? undefined : first.value.cid;
            const started = Date.now();
            await streamOn.release();
            const sleepOn = await driver.acquireConnection();
            const [sleeper] = await collect(
              sleepOn.query<{ id: string }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
            );
            const sleeping = sleepOn.execute({ sql: 'DO SLEEP(1)' });
            await new Promise((resolve) => setTimeout(resolve, 100));
            await sleepOn.release();
            const slept = await sleeping;
            const releasedIn = Date.now() - started;
            const held = await Promise.all([
              driver.acquireConnection(),
              driver.acquireConnection(),
            ]);
            const ids = await Promise.all(
              held.map(async (connection) => {
                const [row] = await collect(
                  connection.query<{ id: string }>({ sql: 'SELECT CONNECTION_ID() AS id' }),
                );
                return row?.id;
              }),
            );
            await Promise.all(held.map((connection) => connection.release()));
            await driver.close();
            expect({
              releasedQuickly: releasedIn < 5000,
              slept,
              opened: opened() - before,
              reused: [streamed, sleeper?.id].every((id) => ids.includes(id)),
              state: driver.state,
            }).toEqual({
              releasedQuickly: true,
              slept: { affectedRows: 0 },
              opened: 0,
              reused: true,
              state: 'closed',
            });
          }),
        server.urlVariable,
      );
    });

    it.runIf(server.cachingSha2Password)(
      'fails a statement at once when the server refuses the sign-in or the account needs the server public key, and neither is transient, as on Postgres',
      async () => {
        await withMysqlDatabase(async ({ url, name }) => {
          const admin = await server.control.create(url);
          const user = `${name.slice(-12)}_s`;
          try {
            await admin.query(
              `CREATE USER '${user}'@'%' IDENTIFIED WITH caching_sha2_password BY 'pw-sign-in'`,
            );
            const failure = async (password: string, allowPublicKeyRetrieval: boolean) => {
              const asUser = new URL(url);
              asUser.username = user;
              asUser.password = password;
              asUser.searchParams.set('allowPublicKeyRetrieval', String(allowPublicKeyRetrieval));
              const started = Date.now();
              const error = await withDriver(
                asUser.toString(),
                (driver) => driver.execute({ sql: 'SELECT 1' }),
                { poolOptions: { connectionTimeoutMillis: 10_000 } },
              ).catch((thrown: unknown) => thrown);
              return { error: Object(error), fast: Date.now() - started < 3000 };
            };
            expect({
              publicKey: await failure('pw-sign-in', false),
              password: await failure('wrong', true),
            }).toMatchObject({
              publicKey: {
                error: { kind: 'sql_connection', transient: false },
                fast: true,
              },
              password: {
                error: { kind: 'sql_query', sqlState: '28000' },
                fast: true,
              },
            });
          } finally {
            await admin.query(`DROP USER IF EXISTS '${user}'@'%'`).catch(() => undefined);
            await admin.close();
          }
        }, server.urlVariable);
      },
    );

    it('runs a statement waiting for a pooled connection once one is free, when a statement on another connection fails with an error MySQL also refuses a sign-in with', async () => {
      await withMysqlDatabase(
        ({ url, name }) =>
          withDriver(
            url,
            async (driver) => {
              const user = `${name.slice(-12)}_p`;
              const held = await driver.acquireConnection();
              try {
                const sleeping = driver.execute({ sql: 'SELECT SLEEP(1)' });
                await new Promise((resolve) => setTimeout(resolve, 200));
                const waiting = collect(driver.query({ sql: 'SELECT 1 AS n' }));
                await new Promise((resolve) => setTimeout(resolve, 200));
                const failed = await held
                  .execute({ sql: `CREATE USER '${user}'@'%' IDENTIFIED WITH no_such_plugin` })
                  .catch((error: unknown) => error);
                expect({ failed, waiting: await waiting, slept: await sleeping }).toEqual({
                  failed: expect.objectContaining({ kind: 'sql_query', sqlState: 'HY000' }),
                  waiting: [{ n: '1' }],
                  slept: { affectedRows: 0 },
                });
              } finally {
                await held.execute({ sql: `DROP USER IF EXISTS '${user}'@'%'` });
                await held.release();
              }
            },
            { poolOptions: { max: 2 } },
          ),
        server.urlVariable,
      );
    });

    it('fails a statement at once as not transient when the server refuses the connection, as on Postgres', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const closedPort = new URL(url);
        closedPort.hostname = '127.0.0.1';
        closedPort.port = '1';
        const started = Date.now();
        const error = await withDriver(
          closedPort.toString(),
          (driver) => driver.execute({ sql: 'SELECT 1' }),
          { poolOptions: { connectionTimeoutMillis: 10_000 } },
        ).catch((thrown: unknown) => thrown);
        expect({ error, fast: Date.now() - started < 3000 }).toEqual({
          error: expect.objectContaining({ kind: 'sql_connection', transient: false }),
          fast: true,
        });
      }, server.urlVariable);
    });

    it('runs a statement once the server accepts connections again, after an earlier statement failed because it refused them, as pg.Pool tries each connect afresh', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const server = new URL(url);
        const port = await freePort();
        const refusing = new URL(url);
        refusing.hostname = '127.0.0.1';
        refusing.port = String(port);
        const proxy = createServer((client) => {
          const upstream = connect(Number(server.port || 3306), server.hostname);
          client.pipe(upstream).pipe(client);
          client.on('error', () => upstream.destroy());
          upstream.on('error', () => client.destroy());
        });
        try {
          const outcomes = await withDriver(
            refusing.toString(),
            async (driver) => {
              const refused = await driver
                .execute({ sql: 'SELECT 1' })
                .catch((error: unknown) => error);
              await new Promise((resolve) => setTimeout(resolve, 700));
              await new Promise<void>((resolve) => proxy.listen(port, '127.0.0.1', resolve));
              const afterReturn = await collect(driver.query({ sql: 'SELECT 2 AS n' }));
              return { refused, afterReturn };
            },
            { poolOptions: { connectionTimeoutMillis: 500 } },
          );
          expect(outcomes).toEqual({
            refused: expect.objectContaining({ kind: 'sql_connection', transient: false }),
            afterReturn: [{ n: '2' }],
          });
        } finally {
          await new Promise((resolve) => proxy.close(resolve));
        }
      }, server.urlVariable);
    });

    it('returns each connection the pool hands to a statement that already failed straight to the pool, so the pool serves every such request and then runs the next statement on its one connection', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const server = new URL(url);
        const port = await freePort();
        const refusing = new URL(url);
        refusing.hostname = '127.0.0.1';
        refusing.port = String(port);
        let opened = 0;
        const proxy = createServer((client) => {
          opened += 1;
          const upstream = connect(Number(server.port || 3306), server.hostname);
          client.pipe(upstream).pipe(client);
          client.on('error', () => upstream.destroy());
          upstream.on('error', () => client.destroy());
        });
        try {
          const outcomes = await withDriver(
            refusing.toString(),
            async (driver) => {
              const refused = await Promise.all(
                Array.from({ length: 5 }, (_, n) =>
                  driver.execute({ sql: `SELECT ${n}` }).catch((error: unknown) => error),
                ),
              );
              await new Promise<void>((resolve) => proxy.listen(port, '127.0.0.1', resolve));
              const started = Date.now();
              const afterReturn = await collect(driver.query({ sql: 'SELECT 2 AS n' }));
              const waited = Date.now() - started;
              const next = await collect(driver.query({ sql: 'SELECT 3 AS n' }));
              return { refused, afterReturn, next, beforeTimeout: waited < 2000 };
            },
            { poolOptions: { max: 1, connectionTimeoutMillis: 2500 } },
          );
          expect({ ...outcomes, opened }).toEqual({
            refused: Array.from({ length: 5 }, () =>
              expect.objectContaining({ kind: 'sql_connection', transient: false }),
            ),
            afterReturn: [{ n: '2' }],
            next: [{ n: '3' }],
            beforeTimeout: true,
            opened: 1,
          });
        } finally {
          await new Promise((resolve) => proxy.close(resolve));
        }
      }, server.urlVariable);
    });

    it('gives up waiting for a pooled connection after connectionTimeoutMillis', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(
            url,
            async (driver) => {
              const held = await driver.acquireConnection();
              const waiting = collect(driver.query({ sql: 'SELECT 1 AS n' }));
              await expect(waiting).rejects.toMatchObject({
                kind: 'sql_connection',
                transient: true,
              });
              await held.release();
              expect(await collect(driver.query({ sql: 'SELECT 2 AS n' }))).toEqual([{ n: '2' }]);
            },
            { poolOptions: { max: 1, connectionTimeoutMillis: 200 } },
          ),
        server.urlVariable,
      );
    });

    it('opens no connection before the first statement needs one, as pg.Pool does', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withCountingProxy(url, async (proxyUrl, { opened }) => {
            const before = opened();
            await withDriver(proxyUrl.toString(), async (driver) => {
              await new Promise((resolve) => setTimeout(resolve, 300));
              const atConnect = opened() - before;
              await collect(driver.query({ sql: 'SELECT 1 AS n' }));
              expect({ atConnect, afterOne: opened() - before }).toEqual({
                atConnect: 0,
                afterOne: 1,
              });
            });
          }),
        server.urlVariable,
      );
    });

    it('commits and rolls back a transaction on one connection, and reports affected rows', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await driver.execute({ sql: 'CREATE TABLE t (id int PRIMARY KEY)' });
            const connection = await driver.acquireConnection();
            try {
              const rolledBack = await connection.beginTransaction();
              await rolledBack.execute({
                sql: 'INSERT INTO t VALUES (?), (?)',
                params: [1, 2],
              });
              await rolledBack.rollback();
              const committed = await connection.beginTransaction();
              const stats = await committed.execute({
                sql: 'INSERT INTO t VALUES (?), (?)',
                params: [3, 4],
              });
              await committed.commit();
              expect({
                stats,
                rows: await collect(driver.query({ sql: 'SELECT id FROM t ORDER BY id' })),
              }).toEqual({ stats: { affectedRows: 2 }, rows: [{ id: '3' }, { id: '4' }] });
            } finally {
              await connection.release();
            }
          }),
        server.urlVariable,
      );
    });

    it('waits in close() for a stream in flight to finish', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const driver = server.runtime.create(streaming);
        await driver.connect({ kind: 'url', url });
        const iterator = driver.query({ sql: numbers })[Symbol.asyncIterator]();
        const first = await iterator.next();
        let closed = false;
        const closing = driver.close().then(() => {
          closed = true;
        });
        const rest = [await iterator.next(), await iterator.next(), await iterator.next()];
        await closing;
        expect({ first, rest, closed, state: driver.state }).toEqual({
          first: { done: false, value: { n: '1' } },
          rest: [
            { done: false, value: { n: '2' } },
            { done: false, value: { n: '3' } },
            { done: true, value: undefined },
          ],
          closed: true,
          state: 'closed',
        });
      }, server.urlVariable);
    });

    it('waits in close() for a connection it handed out to be released', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const driver = server.runtime.create();
        await driver.connect({ kind: 'url', url });
        const connection = await driver.acquireConnection();
        let closed = false;
        const closing = driver.close().then(() => {
          closed = true;
        });
        const rows = await collect(connection.query({ sql: 'SELECT 1 AS n' }));
        const closedBeforeRelease = closed;
        await connection.release();
        await closing;
        expect({ rows, closedBeforeRelease, closed }).toEqual({
          rows: [{ n: '1' }],
          closedBeforeRelease: false,
          closed: true,
        });
      }, server.urlVariable);
    });

    it('ends a stream whose connection is lost with a transient SqlConnectionError, and close() still finishes', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const admin = await server.control.create(url);
        const driver = server.runtime.create(streaming);
        await driver.connect({ kind: 'url', url });
        try {
          const rows = driver.query<{ cid: string }>({ sql: slowRows })[Symbol.asyncIterator]();
          const first = await rows.next();
          await admin.query(`KILL ${first.done ? '' : first.value.cid}`);
          await expect(drain(rows)).rejects.toMatchObject({
            kind: 'sql_connection',
            transient: true,
          });
          await driver.close();
          expect(driver.state).toBe('closed');
        } finally {
          await admin.close();
        }
      }, server.urlVariable);
    });

    it('stops reading a held connection that is lost after the caller broke out of its stream', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const admin = await server.control.create(url);
        const driver = server.runtime.create(streaming);
        await driver.connect({ kind: 'url', url });
        try {
          const connection = await driver.acquireConnection();
          for await (const row of connection.query<{ cid: string }>({
            sql: slowRows,
          })) {
            await admin.query(`KILL ${row.cid}`);
            break;
          }
          await connection.destroy();
          await driver.close();
          expect(driver.state).toBe('closed');
        } finally {
          await admin.close();
        }
      }, server.urlVariable);
    });

    it('leaves the values of a statement MySQL refuses when it runs out of its error, from a stream, from a whole result and from execute', async () => {
      await withMysqlDatabase(async ({ url }) => {
        const value = 'distinctive-value-5d1c9e';
        const request = { sql: 'INSERT INTO t VALUES (?1)', params: [value] };
        const errors = async (driver: ReturnType<typeof server.runtime.create>) => [
          await collect(driver.query(request)).catch((error: unknown) => error),
          await driver.execute(request).catch((error: unknown) => error),
        ];
        await withDriver(url, (driver) =>
          driver.execute({ sql: "CREATE TABLE t (s VARCHAR(40), CHECK (s = 'allowed'))" }),
        );
        const all = [
          ...(await withDriver(url, errors, streaming)),
          ...(await withDriver(url, errors)),
        ];
        expect(
          all.map((error) => ({
            sqlState: Object(error).sqlState,
            leaked: inspect(error, { depth: 10 }).includes(value),
          })),
        ).toEqual(Array.from({ length: 4 }, () => ({ sqlState: '23514', leaked: false })));
      }, server.urlVariable);
    });

    it('reports a query error with its SQLSTATE', async () => {
      await withMysqlDatabase(
        ({ url }) =>
          withDriver(url, async (driver) => {
            await expect(
              collect(driver.query({ sql: 'SELECT * FROM missing' })),
            ).rejects.toMatchObject({ sqlState: '42S02' });
            expect(await collect(driver.query({ sql: 'SELECT 1 AS n' }))).toEqual([{ n: '1' }]);
          }),
        server.urlVariable,
      );
    });
  });

  describe(`${server.displayName} runtime driver before connect`, () => {
    it('refuses to run anything', async () => {
      const driver = server.runtime.create();
      await expect(collect(driver.query({ sql: 'SELECT 1' }))).rejects.toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
      });
      await expect(driver.execute({ sql: 'SELECT 1' })).rejects.toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
      });
      await expect(driver.acquireConnection()).rejects.toMatchObject({
        code: 'DRIVER.NOT_CONNECTED',
      });
      expect(driver.state).toBe('unbound');
    });
  });
}

for (const server of driverServers) describeRuntimeDriver(server);
