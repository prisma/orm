import type { Connection } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { FastPreparedQuery, prepareFastBindValues } from '../src/fast-prepared-query';

function createMockConnection() {
  const calls: string[] = [];
  const conn = {
    parsedStatements: {} as Record<string, string>,
    submittedNamedStatements: {} as Record<string, string>,
    stream: { cork: vi.fn(), uncork: vi.fn() },
    parse: vi.fn((cfg: { name: string; text: string }) => {
      calls.push(`parse:${cfg.name}`);
    }),
    bind: vi.fn((cfg: { statement: string }) => {
      calls.push(`bind:${cfg.statement}`);
    }),
    describe: vi.fn(() => {
      calls.push('describe');
    }),
    execute: vi.fn(() => {
      calls.push('execute');
    }),
    sync: vi.fn(() => {
      calls.push('sync');
    }),
  };
  return { conn, calls };
}

describe('FastPreparedQuery', () => {
  it('sends Parse and Describe only on first execution and skips both on repeat executions', () => {
    const { conn, calls } = createMockConnection();
    const results: unknown[] = [];

    const q1 = new FastPreparedQuery(
      'pn_1',
      'SELECT id, name FROM users WHERE id = $1',
      ['42'],
      (err, res) => {
        expect(err).toBeNull();
        results.push(res);
      },
    );
    expect(q1.submit(conn as unknown as Connection)).toBeNull();
    expect(calls).toEqual(['parse:pn_1', 'bind:pn_1', 'describe', 'execute', 'sync']);

    // Simulate pg Client._handleParseComplete + RowDescription + DataRow + ReadyForQuery
    conn.parsedStatements['pn_1'] = q1.text;
    delete conn.submittedNamedStatements['pn_1'];
    q1.handleRowDescription({ fields: [{ name: 'id' }, { name: 'name' }] });
    q1.handleDataRow({ fields: ['42', 'Ada'] });
    q1.handleReadyForQuery(conn as unknown as Connection);

    calls.length = 0;
    const q2 = new FastPreparedQuery(
      'pn_1',
      'SELECT id, name FROM users WHERE id = $1',
      ['99'],
      (err, res) => {
        expect(err).toBeNull();
        results.push(res);
      },
    );
    expect(q2.submit(conn as unknown as Connection)).toBeNull();
    expect(calls).toEqual(['bind:pn_1', 'execute', 'sync']);

    q2.handleDataRow({ fields: ['99', 'Grace'] });
    q2.handleReadyForQuery(conn as unknown as Connection);

    expect(results).toEqual([
      { columns: ['id', 'name'], rows: [['42', 'Ada']], empty: false },
      { columns: ['id', 'name'], rows: [['99', 'Grace']], empty: false },
    ]);
    // Reuses exact cached columns array reference
    expect((results[0] as { columns: readonly string[] }).columns).toBe(
      (results[1] as { columns: readonly string[] }).columns,
    );
  });

  it('rejects reusing a statement name with different SQL text', () => {
    const { conn } = createMockConnection();
    conn.parsedStatements['pn_1'] = 'SELECT 1';
    const q = new FastPreparedQuery('pn_1', 'SELECT 2', [], () => {});
    const err = q.submit(conn as unknown as Connection);
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toContain('Prepared statements must be unique');
  });

  it('clears cached columns on handleError so subsequent retries re-describe', () => {
    const { conn, calls } = createMockConnection();
    const q1 = new FastPreparedQuery('pn_1', 'SELECT 1', [], () => {});
    q1.submit(conn as unknown as Connection);
    conn.parsedStatements['pn_1'] = q1.text;
    q1.handleRowDescription({ fields: [{ name: 'a' }] });
    q1.handleError(new Error('stale'), conn as unknown as Connection);

    calls.length = 0;
    const q2 = new FastPreparedQuery('pn_1', 'SELECT 1', [], () => {});
    q2.submit(conn as unknown as Connection);
    expect(calls).toEqual(['bind:pn_1', 'describe', 'execute', 'sync']);
  });
});

describe('prepareFastBindValues', () => {
  it('converts primitives and buffers synchronously', () => {
    const buf = Buffer.from([1, 2]);
    expect(prepareFastBindValues([1, 'a', true, 10n, null, undefined, buf])).toEqual([
      '1',
      'a',
      'true',
      '10',
      null,
      null,
      buf,
    ]);
  });

  it('returns undefined for Date or array parameters to trigger pg fallback', () => {
    expect(prepareFastBindValues([new Date()])).toBeUndefined();
    expect(prepareFastBindValues([[1, 2]])).toBeUndefined();
  });
});
