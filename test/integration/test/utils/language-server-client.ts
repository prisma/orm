import { PassThrough } from 'node:stream';
import { startServer } from '@internal/language-server';

interface LspResponse {
  readonly result?: unknown;
  readonly error?: unknown;
}

/** A client of a language server that runs in this process. */
export function lspClient() {
  const stdin = new PassThrough();
  const controller = new AbortController();
  const pending = new Map<number, (response: LspResponse) => void>();
  let buffer = Buffer.alloc(0);
  let nextId = 0;
  const running = startServer({
    stdin,
    signal: controller.signal,
    stderr: { write: () => {} },
    stdout: {
      write(chunk) {
        buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
        while (true) {
          const headerEnd = buffer.indexOf('\r\n\r\n');
          if (headerEnd < 0) return;
          const length = Number(
            /Content-Length: (\d+)/i.exec(buffer.subarray(0, headerEnd).toString())?.[1],
          );
          const end = headerEnd + 4 + length;
          if (buffer.length < end) return;
          const message: LspResponse & { readonly id?: number } = JSON.parse(
            buffer.subarray(headerEnd + 4, end).toString(),
          );
          buffer = buffer.subarray(end);
          if (message.id !== undefined) {
            pending.get(message.id)?.(message);
            pending.delete(message.id);
          }
        }
      },
    },
  });
  function send(message: object) {
    const body = JSON.stringify({ jsonrpc: '2.0', ...message });
    stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }
  return {
    notify: (method: string, params: object) => send({ method, params }),
    request(method: string, params: object): Promise<LspResponse> {
      const id = ++nextId;
      const response = new Promise<LspResponse>((resolve) => pending.set(id, resolve));
      send({ id, method, params });
      return response;
    },
    async close() {
      controller.abort();
      stdin.end();
      await running;
    },
  };
}
