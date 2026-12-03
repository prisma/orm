const CONNECTION_FAILED_FIX =
  'Verify the database URL, ensure the database is reachable, and confirm credentials/permissions';

const THIS_MACHINE_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

const WAYS_TO_GET_A_DATABASE = [
  'No PostgreSQL running on this machine yet? Any of these gives you a database:',
  '  A local PostgreSQL, for example in Docker: https://www.prisma.io/docs/prisma-orm/local-database',
  '  `npx create-db@latest`: a hosted Prisma Postgres database with no account. It prints a connection string and a claim URL; claim the database with a free Prisma account within 72 hours or it is deleted',
  '  Your own PostgreSQL: set DATABASE_URL in .env to its connection string',
];

/**
 * Whether the connection was refused, which usually means nothing listens at the address. Node
 * tries each address a name such as `localhost` resolves to, and reports the failures together as
 * one error that carries the code of its first member, so the members decide, not that code.
 */
function connectionRefused(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  if ('errors' in error && Array.isArray(error.errors) && error.errors.length > 0) {
    return error.errors.every(connectionRefused);
  }
  return 'code' in error && error.code === 'ECONNREFUSED';
}

/**
 * The `fix` of `DRIVER.CONNECTION_FAILED`. When the URL points at this machine and the connection
 * is refused, the user may have no database yet, so it also lists ways to get one. Any other host,
 * and any other failure (a wrong password, a timeout), gets the general advice only.
 */
export function connectionFailedFix(host: string | undefined, error: unknown): string {
  if (host === undefined || !THIS_MACHINE_HOSTS.has(host.toLowerCase())) {
    return CONNECTION_FAILED_FIX;
  }
  if (!connectionRefused(error)) {
    return CONNECTION_FAILED_FIX;
  }
  return [CONNECTION_FAILED_FIX, ...WAYS_TO_GET_A_DATABASE].join('\n');
}
