import { connect, createServer, type Socket } from 'node:net';

const SSL_REQUEST_CODE = 80_877_103;
const PASSWORD_MESSAGE = 'p';

export interface PasswordCheckingProxy {
  readonly url: string;
  readonly passwords: readonly string[];
  readonly startupParameters: readonly Readonly<Record<string, string>>[];
  readonly sslRequests: number;
  closedConnections(count: number): Promise<void>;
  close(): Promise<void>;
}

function authenticationCleartextPassword(): Buffer {
  const message = Buffer.alloc(9);
  message.write('R', 0);
  message.writeInt32BE(8, 1);
  message.writeInt32BE(3, 5);
  return message;
}

function passwordAuthenticationFailed(): Buffer {
  const fields = Buffer.from('SFATAL\0VFATAL\0C28P01\0Mpassword authentication failed\0\0', 'utf8');
  const header = Buffer.alloc(5);
  header.write('E', 0);
  header.writeInt32BE(fields.length + 4, 1);
  return Buffer.concat([header, fields]);
}

function parametersOf(message: Buffer): Record<string, string> {
  const fields = message.subarray(8).toString('utf8').split('\0');
  const parameters: Record<string, string> = {};
  for (let index = 0; index + 1 < fields.length && fields[index] !== ''; index += 2) {
    parameters[fields[index] ?? ''] = fields[index + 1] ?? '';
  }
  return parameters;
}

export async function startPasswordCheckingProxy(
  upstreamUrl: string,
  accepts: (password: string) => boolean,
): Promise<PasswordCheckingProxy> {
  const upstream = new URL(upstreamUrl);
  const sockets = new Set<Socket>();
  const passwords: string[] = [];
  const startupParameters: Record<string, string>[] = [];
  let sslRequests = 0;
  let closed = 0;
  const closeWaiters: { readonly count: number; readonly resolve: () => void }[] = [];

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  };

  const server = createServer((client) => {
    track(client);
    let database: Socket | undefined;
    client.on('close', () => {
      const onUpstreamClosed = () => {
        closed += 1;
        for (const waiter of closeWaiters.filter((entry) => entry.count <= closed)) {
          closeWaiters.splice(closeWaiters.indexOf(waiter), 1);
          waiter.resolve();
        }
      };
      if (database === undefined || database.destroyed) onUpstreamClosed();
      else {
        database.once('close', onUpstreamClosed);
        database.destroy();
      }
    });

    let buffered = Buffer.alloc(0);
    let startup: Buffer | undefined;
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      while (startup === undefined && buffered.length >= 8) {
        const length = buffered.readInt32BE(0);
        if (buffered.length < length) return;
        const message = buffered.subarray(0, length);
        buffered = buffered.subarray(length);
        if (message.readInt32BE(4) === SSL_REQUEST_CODE) {
          sslRequests += 1;
          client.write('N');
          continue;
        }
        startup = message;
        startupParameters.push(parametersOf(message));
        client.write(authenticationCleartextPassword());
      }
      if (startup === undefined || buffered.length < 5) return;
      const length = buffered.readInt32BE(1);
      if (buffered.length < length + 1) return;
      if (buffered.toString('utf8', 0, 1) !== PASSWORD_MESSAGE) {
        client.destroy();
        return;
      }
      const password = buffered.toString('utf8', 5, length);
      client.off('data', onData);
      passwords.push(password);
      if (!accepts(password)) {
        client.end(passwordAuthenticationFailed());
        return;
      }
      const upstreamSocket = connect(Number(upstream.port), upstream.hostname);
      database = upstreamSocket;
      track(upstreamSocket);
      upstreamSocket.on('close', () => client.destroy());
      upstreamSocket.write(startup);
      client.pipe(upstreamSocket);
      upstreamSocket.pipe(client);
    };
    client.on('data', onData);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const proxyUrl = new URL(upstreamUrl);
  proxyUrl.hostname = '127.0.0.1';
  proxyUrl.port = String(typeof address === 'object' && address !== null ? address.port : 0);
  proxyUrl.password = '';

  return {
    url: proxyUrl.toString(),
    passwords,
    startupParameters,
    get sslRequests() {
      return sslRequests;
    },
    closedConnections: (count) =>
      count <= closed
        ? Promise.resolve()
        : new Promise((resolve) => closeWaiters.push({ count, resolve })),
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
