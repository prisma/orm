import type { SessionSettings } from '@internal/framework-components/components';
import type {
  RuntimeDriverDescriptor,
  RuntimeDriverInstance,
} from '@internal/framework-components/execution';
import type {
  SqlConnection,
  SqlDriver,
  SqlExecuteRequest,
  SqlExplainResult,
  SqlQueryable,
  SqlQueryResult,
  SqlStatementStats,
} from '@internal/sql-relational-core/ast';
import { ifDefined } from '@internal/utils/defined';
import { postgresDriverCapabilities } from '../core/capabilities';
import { postgresDriverDescriptorMeta } from '../core/descriptor-meta';
import {
  CHECK_WHAT_THE_TRANSACTION_STORED,
  CREATE_A_NEW_CLIENT,
  driverError,
  notConnectedError,
} from '../driver-error';
import {
  createBoundDriverFromBinding,
  type PostgresBinding,
  type PostgresDriverCreateOptions,
} from '../postgres-driver';

export type PostgresRuntimeDriver = RuntimeDriverInstance<'sql', 'postgres'> &
  SqlDriver<PostgresBinding>;

const USE_BEFORE_CONNECT_MESSAGE =
  'Postgres driver not connected. Call connect(binding) before acquireConnection or execute.';
const CLOSED_MESSAGE = 'Postgres driver is closed. Call connect(binding) to reconnect.';
const CONNECTION_LOST_MESSAGE =
  'Postgres connection lost or closed. Call connect(binding) to reconnect.';
const ALREADY_CONNECTED_MESSAGE =
  'Postgres driver already connected. Call close() before reconnecting with a new binding.';

function unboundQuery<Row>(notConnected: () => Error): AsyncIterable<Row> {
  return {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          throw notConnected();
        },
      };
    },
  };
}

type DisconnectedState = 'unbound' | 'closed' | 'connectionLost';

const notConnectedMessages: Record<DisconnectedState, string> = {
  unbound: USE_BEFORE_CONNECT_MESSAGE,
  closed: CLOSED_MESSAGE,
  connectionLost: CONNECTION_LOST_MESSAGE,
};

class PostgresUnboundDriverImpl
  implements PostgresRuntimeDriver, Pick<Required<SqlQueryable>, 'queryAll'>
{
  readonly familyId = 'sql' as const;
  readonly targetId = 'postgres' as const;
  readonly capabilities = postgresDriverCapabilities;

  #delegate: SqlDriver<PostgresBinding> | null = null;
  #disconnectedState: DisconnectedState = 'unbound';
  #cursorOpts: PostgresDriverCreateOptions['cursor'];
  #preparedStatements: PostgresDriverCreateOptions['preparedStatements'];
  #sessionSettings: PostgresDriverCreateOptions['sessionSettings'];
  #allowBeginWithFirstStatement: PostgresDriverCreateOptions['allowBeginWithFirstStatement'];

  constructor(options?: PostgresDriverCreateOptions) {
    this.#cursorOpts = options?.cursor;
    this.#preparedStatements = options?.preparedStatements;
    this.#sessionSettings = options?.sessionSettings;
    this.#allowBeginWithFirstStatement = options?.allowBeginWithFirstStatement;
  }

  get state(): 'unbound' | 'connected' | 'closed' {
    if (this.#delegate !== null) {
      return 'connected';
    }
    return this.#disconnectedState === 'unbound' ? 'unbound' : 'closed';
  }

  #notConnectedError(): Error {
    const message = notConnectedMessages[this.#disconnectedState];
    return this.#disconnectedState === 'connectionLost'
      ? notConnectedError(
          message,
          'The driver had only one connection, and it was lost, destroyed or given up. If its last transaction got no answer to its COMMIT, that transaction may have been stored.',
          [CHECK_WHAT_THE_TRANSACTION_STORED, CREATE_A_NEW_CLIENT],
        )
      : driverError('DRIVER.NOT_CONNECTED', message);
  }

  #requireDelegate(): SqlDriver<PostgresBinding> {
    const delegate = this.#delegate;
    if (delegate === null) {
      throw this.#notConnectedError();
    }
    return delegate;
  }

  async connect(binding: PostgresBinding): Promise<void> {
    if (this.#delegate !== null) {
      throw driverError('DRIVER.ALREADY_CONNECTED', ALREADY_CONNECTED_MESSAGE, {
        bindingKind: binding.kind,
      });
    }
    this.#delegate = createBoundDriverFromBinding(binding, this.#cursorOpts, {
      preparedStatements: this.#preparedStatements,
      sessionSettings: this.#sessionSettings,
      allowBeginWithFirstStatement: this.#allowBeginWithFirstStatement,
    });
    this.#disconnectedState = 'unbound';
  }

  async acquireConnection(): Promise<SqlConnection> {
    const delegate = this.#requireDelegate();
    const connection = await delegate.acquireConnection();
    return this.#wrapConnection(connection, delegate);
  }

  /**
   * Wraps an acquired connection so that teardown paths which close the
   * underlying delegate (notably `destroy()` on a pgClient binding, where
   * the single socket means a destroyed connection invalidates the driver)
   * also reset our own `#delegate` reference. Without this, a failed
   * transaction rollback would leave the outer unbound wrapper reporting
   * `connected` while routing subsequent work to an already-ended delegate.
   */
  #wrapConnection(connection: SqlConnection, delegate: SqlDriver<PostgresBinding>): SqlConnection {
    const syncDelegateState = (): void => {
      if (this.#delegate === delegate && delegate.state === 'closed') {
        this.#delegate = null;
        this.#disconnectedState = 'connectionLost';
      }
    };
    const wrapped: SqlConnection & Pick<Required<SqlQueryable>, 'queryAll'> = {
      beginTransaction: connection.beginTransaction.bind(connection),
      query: connection.query.bind(connection),
      queryAll: (request) => connection.queryAll?.(request),
      execute: connection.execute.bind(connection),
      release: async () => {
        try {
          await connection.release();
        } finally {
          syncDelegateState();
        }
      },
      destroy: async (reason?: unknown) => {
        try {
          await connection.destroy(reason);
        } finally {
          syncDelegateState();
        }
      },
    };
    if (connection.explain) {
      wrapped.explain = connection.explain.bind(connection);
    }
    return wrapped;
  }

  async close(): Promise<void> {
    const delegate = this.#delegate;
    this.#delegate = null;
    this.#disconnectedState = 'closed';
    await delegate?.close();
  }

  query<Row = Record<string, unknown>>(request: SqlExecuteRequest): AsyncIterable<Row> {
    const delegate = this.#delegate;
    return delegate === null
      ? unboundQuery<Row>(() => this.#notConnectedError())
      : delegate.query<Row>(request);
  }

  queryAll(request: SqlExecuteRequest): Promise<SqlQueryResult> | undefined {
    return this.#delegate?.queryAll?.(request);
  }

  async execute(request: SqlExecuteRequest): Promise<SqlStatementStats> {
    return this.#requireDelegate().execute(request);
  }

  async explain(request: SqlExecuteRequest): Promise<SqlExplainResult> {
    const delegate = this.#requireDelegate();
    const explain = delegate.explain;
    if (explain === undefined) {
      throw driverError('DRIVER.NOT_CONNECTED', USE_BEFORE_CONNECT_MESSAGE);
    }
    return explain.call(delegate, request);
  }
}

const postgresRuntimeDriverDescriptor: Omit<
  RuntimeDriverDescriptor<'sql', 'postgres', PostgresDriverCreateOptions, PostgresRuntimeDriver>,
  'capabilities'
> & { readonly capabilities: typeof postgresDriverCapabilities } = {
  ...postgresDriverDescriptorMeta,
  capabilities: postgresDriverCapabilities,
  create(
    options?: PostgresDriverCreateOptions,
    sessionSettings?: SessionSettings,
  ): PostgresRuntimeDriver {
    return new PostgresUnboundDriverImpl({
      ...options,
      ...ifDefined('sessionSettings', sessionSettings),
    });
  },
};

export default postgresRuntimeDriverDescriptor;
export type { PostgresPassword } from '../connection-password';
export type {
  PostgresBinding,
  PostgresDriverCreateOptions,
} from '../postgres-driver';
export { createPgClient, createPgPool } from '../session-settings';
