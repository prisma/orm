import type { RuntimeLog } from '@internal/framework-components/runtime';
import { SelectAst, TableSource } from '@internal/sql-relational-core/ast';
import type { SqlExecutionPlan } from '@internal/sql-relational-core/plan';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SqlMiddleware } from '../src/middleware/sql-middleware';
import { createSetup, meta } from './transaction-activity-fixtures';

function select(): SqlExecutionPlan {
  return {
    sql: 'select id from t',
    params: [],
    ast: SelectAst.from(TableSource.named('t')),
    meta,
  };
}

const throwingLog: RuntimeLog = {
  info() {},
  warn() {
    throw new Error('logger failed');
  },
  error() {},
};

const warningMiddleware: SqlMiddleware = {
  name: 'warning',
  familyId: 'sql',
  beforeEncode(_plan, ctx) {
    ctx.log.warn({ code: 'TEST.WARNING', message: 'a middleware warning' });
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the warning of a middleware', () => {
  it('reaches console.warn, and no other console method, when the runtime is given no log', async () => {
    const spies = {
      debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
      info: vi.spyOn(console, 'info').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    };
    const { runtime } = createSetup({ middleware: [warningMiddleware] });

    await runtime.query(select()).toArray();

    expect({
      debug: spies.debug.mock.calls,
      info: spies.info.mock.calls,
      warn: spies.warn.mock.calls,
      error: spies.error.mock.calls,
    }).toEqual({
      debug: [],
      info: [],
      warn: [[expect.objectContaining({ code: 'TEST.WARNING' })]],
      error: [],
    });
  });

  it('does not fail the query when the log throws', async () => {
    const { runtime } = createSetup({ middleware: [warningMiddleware], log: throwingLog });

    await expect(runtime.query(select()).toArray()).resolves.toEqual(expect.any(Array));
  });
});
