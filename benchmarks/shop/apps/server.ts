import http from 'node:http';

export type Requests = Record<string, (n: number) => PromiseLike<unknown>>;

export const databaseUrl = process.env['SHOP_DATABASE_URL'];

let signups = 0;

export function newCustomer() {
  signups++;
  return {
    company: `Company ${signups}`,
    contact: `Contact ${signups}`,
    city: signups % 3 === 0 ? null : `City ${signups}`,
    country: 'NL',
    phone: `+31 ${signups}`,
  };
}

export function newOrder(n: number) {
  return {
    order: { customerId: n, placedAt: new Date(), freight: n % 900, shipCity: `City ${n % 500}` },
    items: [1, 2, 3].map((i) => ({ product: `Product ${i}`, quantity: i, cents: 100 * i })),
  };
}

/** Serves each request at `/<name>?n=<number>`, and the CPU time this process has used, in µs, at `/cpu`. */
export function serve(requests: Requests): void {
  const server = http.createServer(async (request, response) => {
    try {
      const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
      const name = pathname.slice(1);
      const body =
        name === 'cpu' ? cpuTime() : await requests[name]?.(Number(searchParams.get('n')));
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(body));
    } catch (error) {
      console.error(error);
      response.statusCode = 500;
      response.end(String(error));
    }
  });
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (address !== null && typeof address === 'object') console.log(address.port);
  });
}

function cpuTime(): number {
  const { user, system } = process.cpuUsage();
  return user + system;
}
