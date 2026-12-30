import { connect, createServer, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTelemetryDb } from '../src/db';
import { createHandler } from '../src/handler';
import { resetTelemetrySchema } from './db-setup';

const CLI_WAITS_MS = 1_500;

async function proxyThatCanGoSilent(target: URL) {
  let forwarding: { active: boolean }[] = [];
  const sockets: Socket[] = [];
  const server = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname);
    const link = { active: true };
    forwarding.push(link);
    sockets.push(client, upstream);
    for (const [from, to] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      from.on('data', (chunk) => link.active && to.write(chunk));
      from.on('close', () => link.active && to.destroy());
      from.on('error', () => undefined);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('proxy has no port');
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String(address.port);
  return {
    url: url.toString(),
    silenceOpenConnections() {
      for (const link of forwarding) link.active = false;
      forwarding = [];
    },
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

describe('after Compute paused the service', () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;

  beforeAll(async () => {
    database = await createDevDatabase();
    await resetTelemetrySchema(database.connectionString);
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (database) await database.close();
  }, timeouts.spinUpPpgDev);

  it('stores an event before the CLI stops waiting, although earlier connections died', async () => {
    const proxy = await proxyThatCanGoSilent(new URL(database.connectionString));
    const db = createTelemetryDb(proxy.url);
    const handler = createHandler({ db });
    const sendEvent = () =>
      handler(
        new Request('http://telemetry/events', {
          method: 'POST',
          body: JSON.stringify({
            installationId: 'paused',
            version: '8.0.1',
            command: 'init',
            runtimeName: 'node',
            runtimeVersion: '24',
            os: 'linux',
            arch: 'x64',
          }),
        }),
      ).then((response) => response.status);

    try {
      expect(await sendEvent()).toBe(202);
      await sleep(2_000);
      proxy.silenceOpenConnections();

      const outcome = await Promise.race([
        sendEvent(),
        sleep(CLI_WAITS_MS).then(() => 'the CLI gave up'),
      ]);

      expect(outcome).toBe(202);
    } finally {
      proxy.close();
      await db.close();
    }
  });
});
