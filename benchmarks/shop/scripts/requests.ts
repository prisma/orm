export const READS = ['customer', 'customers', 'names', 'export', 'loop', 'order', 'account'];
export const WRITES = ['signup', 'edit', 'checkout'];

/** The largest `n` a request takes: the last customer, order, or start of a full page. */
export const largest = (request: string): number => {
  if (request === 'order') return 50_000;
  return ['customers', 'names', 'export', 'loop'].includes(request) ? 9_000 : 10_000;
};
