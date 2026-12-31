import { describe, expect, it } from 'vitest';
import { rowsThenError } from '../src/batch-read-error';

const failure = new Error('the database failed on row 3');
const rows = () => rowsThenError([{ n: 1 }, { n: 2 }], failure);

describe('rowsThenError', () => {
  it('gives the rows, and then the error', async () => {
    const read = rows();

    expect(await read.next()).toEqual({ done: false, value: { n: 1 } });
    expect(await read.next()).toEqual({ done: false, value: { n: 2 } });
    await expect(read.next()).rejects.toBe(failure);
  });

  it('gives the error to a caller that stops', async () => {
    const read = rows();
    await read.next();

    await expect(read.return()).rejects.toBe(failure);
  });
});
