import { type AddressInfo, connect, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const WORDS =
  /BEGIN|COMMIT|ROLLBACK TO SAVEPOINT|ROLLBACK|RELEASE SAVEPOINT|SAVEPOINT|INSERT|UPDATE|SELECT|EXPLAIN/g;

/** What the proxy does with the first message that has `text` in it. */
export type Interference =
  | { readonly text: string; readonly does: 'cut before the server gets it' }
  | { readonly text: string; readonly does: 'cut before the client gets the answer' }
  | { readonly text: string; readonly does: 'hold back'; readonly millis: number }
  | { readonly text: string; readonly does: 'garble'; readonly into: string };

export interface RecordingProxy {
  readonly url: string;
  /** The statements the client sent since `interfere` or the start, those of one message joined with `+`. */
  sent(): readonly string[];
  /** Starts a new record, and interferes with the next message that matches. */
  interfere(interference?: Interference): void;
  close(): Promise<void>;
}

/** Stands between a client and a PostgreSQL server, and records what the client sends in one write. */
export async function startRecordingProxy(serverUrl: string): Promise<RecordingProxy> {
  const url = new URL(serverUrl);
  const upstreamAddress = { port: Number(url.port || 5432), host: url.hostname };
  let sent: string[] = [];
  let next: Interference | undefined;

  const proxy = createServer((client) => {
    const upstream = connect(upstreamAddress);
    let written = Promise.resolve();
    let mute = false;
    const cut = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('data', (data) => {
      const text = data.toString('latin1');
      const words = text.match(WORDS);
      if (words !== null) sent.push(words.join('+'));
      const interference = next !== undefined && text.includes(next.text) ? next : undefined;
      let outgoing: string | Uint8Array = data;
      if (interference !== undefined) {
        next = undefined;
        if (interference.does === 'cut before the server gets it') return cut();
        if (interference.does === 'cut before the client gets the answer') mute = true;
        if (interference.does === 'hold back') {
          const { millis } = interference;
          written = written.then(() => sleep(millis));
        }
        if (interference.does === 'garble') {
          outgoing = Buffer.from(text.replace(interference.text, interference.into), 'latin1');
        }
      }
      written = written.then(() => void upstream.write(outgoing));
      return undefined;
    });
    upstream.on('data', (data) => (mute ? cut() : void client.write(data)));
    client.on('error', () => undefined);
    upstream.on('error', () => undefined);
    client.on('close', () => void written.then(() => upstream.end()));
    upstream.on('close', () => client.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  url.hostname = '127.0.0.1';
  url.port = String((proxy.address() as AddressInfo).port);

  return {
    url: url.href,
    sent: () => sent,
    interfere: (interference) => {
      sent = [];
      next = interference;
    },
    close: async () => void proxy.close(),
  };
}
