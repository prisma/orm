import { blindCast } from '@internal/utils/casts';
import type { ClientBase, Connection, Submittable } from 'pg';

interface RawFieldDescription {
  readonly name: string;
}

interface RawRowDescriptionMessage {
  readonly fields: readonly RawFieldDescription[];
}

interface RawDataRowMessage {
  readonly fields: readonly (string | null)[];
}

interface FastPgConnection {
  readonly parsedStatements: Record<string, string>;
  readonly submittedNamedStatements?: Record<string, string>;
  readonly stream?: { cork?: () => void; uncork?: () => void };
  parse(query: { name: string; text: string; types: number[] }, more: boolean): void;
  bind(
    config: { portal: string; statement: string; values: Array<string | Buffer | null> },
    more: boolean,
  ): void;
  describe(msg: { type: 'P' | 'S'; name: string }, more: boolean): void;
  execute(config: { portal: string; rows: number }, more: boolean): void;
  sync(): void;
  sendCopyFail?(msg: string): void;
}

interface ClientWithConnection {
  readonly connection?: unknown;
}

const statementColumnsCache = new WeakMap<FastPgConnection, Map<string, readonly string[]>>();

function getColumnMap(conn: FastPgConnection): Map<string, readonly string[]> {
  let map = statementColumnsCache.get(conn);
  if (map === undefined) {
    map = new Map();
    statementColumnsCache.set(conn, map);
  }
  return map;
}

function getFastConnection(client: ClientBase): FastPgConnection | undefined {
  const holder = blindCast<ClientWithConnection, 'pg.Client exposes its internal connection'>(
    client,
  );
  const conn = holder.connection;
  if (typeof conn !== 'object' || conn === null) return undefined;
  const rec = blindCast<Record<string, unknown>, 'duck-type check for standard pg Connection'>(
    conn,
  );
  if (
    typeof rec['parsedStatements'] !== 'object' ||
    rec['parsedStatements'] === null ||
    typeof rec['parse'] !== 'function' ||
    typeof rec['bind'] !== 'function' ||
    typeof rec['describe'] !== 'function' ||
    typeof rec['execute'] !== 'function' ||
    typeof rec['sync'] !== 'function'
  ) {
    return undefined;
  }
  return blindCast<FastPgConnection, 'verified standard pg Connection methods and statement cache'>(
    conn,
  );
}

export function supportsFastPreparedQuery(client: ClientBase): boolean {
  return getFastConnection(client) !== undefined;
}

/**
 * Converts primitive/Buffer wire values synchronously before writing anything
 * to the socket. Returns `undefined` when any parameter requires pg's full
 * `prepareValue` handling (e.g. Date, Array, or custom `toPostgres()` object),
 * signaling the caller to fall back to `client.query({ rowMode: 'array' })`.
 */
export function prepareFastBindValues(
  params: readonly unknown[] | undefined,
): Array<string | Buffer | null> | undefined {
  if (params === undefined || params.length === 0) return [];
  const out = new Array<string | Buffer | null>(params.length);
  for (let i = 0; i < params.length; i++) {
    const val = params[i];
    if (val === null || val === undefined) {
      out[i] = null;
    } else if (typeof val === 'string') {
      out[i] = val;
    } else if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
      out[i] = String(val);
    } else if (Buffer.isBuffer(val)) {
      out[i] = val;
    } else if (ArrayBuffer.isView(val)) {
      out[i] = Buffer.from(val.buffer, val.byteOffset, val.byteLength);
    } else {
      return undefined;
    }
  }
  return out;
}

export interface FastPreparedQueryResult {
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<readonly (string | null)[]>;
  readonly empty: boolean;
}

/**
 * Minimal pg `Submittable` for server-side named prepared statements reading
 * text-mode rows as positional arrays. Sends `Parse` and `Describe` only on the
 * first execution of a statement name on a connection; subsequent executions
 * send only `Bind` + `Execute` + `Sync` and accumulate `msg.fields` directly.
 */
export class FastPreparedQuery implements Submittable {
  readonly name: string;
  readonly text: string;
  /** Exposed as `callback` so pg's `query_timeout` wrapper clears its timer on completion. */
  callback?: (error: Error | null, result?: FastPreparedQueryResult) => void;
  readonly #values: Array<string | Buffer | null>;
  readonly #rows: Array<readonly (string | null)[]> = [];
  #conn: FastPgConnection | undefined;
  #columns: readonly string[] = [];
  #empty = false;
  #settled = false;

  constructor(
    name: string,
    text: string,
    values: Array<string | Buffer | null>,
    onDone: (error: unknown, result?: FastPreparedQueryResult) => void,
  ) {
    this.name = name;
    this.text = text;
    this.#values = values;
    this.callback = (err, result) => onDone(err, result);
  }

  submit(connection: Connection): Error | null {
    const conn = blindCast<
      FastPgConnection,
      'submit is called only on clients verified by supportsFastPreparedQuery'
    >(connection);
    const previous = conn.parsedStatements[this.name] ?? conn.submittedNamedStatements?.[this.name];
    if (previous !== undefined && previous !== this.text) {
      return new Error(
        `Prepared statements must be unique - '${this.name}' was used for a different statement`,
      );
    }

    this.#conn = conn;
    const colMap = getColumnMap(conn);
    const cachedCols = colMap.get(this.name);
    const alreadyParsed = previous !== undefined;
    const needsDescribe = !alreadyParsed || cachedCols === undefined;
    if (cachedCols !== undefined) {
      this.#columns = cachedCols;
    }

    conn.stream?.cork?.();
    try {
      if (!alreadyParsed) {
        conn.parse({ name: this.name, text: this.text, types: [] }, true);
        if (conn.submittedNamedStatements !== undefined) {
          conn.submittedNamedStatements[this.name] = this.text;
        }
      }
      conn.bind(
        {
          portal: '',
          statement: this.name,
          values: this.#values,
        },
        true,
      );
      if (needsDescribe) {
        conn.describe({ type: 'P', name: '' }, true);
      }
      conn.execute({ portal: '', rows: 0 }, true);
      conn.sync();
    } finally {
      conn.stream?.uncork?.();
    }
    return null;
  }

  handleRowDescription(msg: RawRowDescriptionMessage): void {
    const fields = msg.fields;
    const cols = new Array<string>(fields.length);
    for (let i = 0; i < fields.length; i++) {
      cols[i] = fields[i]?.name ?? '';
    }
    this.#columns = cols;
    if (this.#conn !== undefined) {
      getColumnMap(this.#conn).set(this.name, cols);
    }
  }

  handleDataRow(msg: RawDataRowMessage): void {
    this.#rows.push(msg.fields);
  }

  handleCommandComplete(_msg: unknown, _connection: Connection): void {
    // No-op: rows are finalized on ReadyForQuery.
  }

  handleEmptyQuery(_connection: Connection): void {
    this.#empty = true;
  }

  handlePortalSuspended(_connection: Connection): void {
    // Unused since rows: 0 fetches all rows in one Execute.
  }

  handleCopyInResponse(_connection: Connection): void {
    this.#conn?.sendCopyFail?.('No source stream defined');
  }

  handleCopyData(_msg: unknown, _connection: Connection): void {
    // No-op.
  }

  handleError(err: unknown, _connection: Connection): void {
    if (this.#conn !== undefined) {
      getColumnMap(this.#conn).delete(this.name);
      if (
        this.#conn.submittedNamedStatements !== undefined &&
        this.#conn.parsedStatements[this.name] === undefined
      ) {
        delete this.#conn.submittedNamedStatements[this.name];
      }
    }
    if (!this.#settled) {
      this.#settled = true;
      const error = err instanceof Error ? err : new Error(String(err));
      this.callback?.(error);
    }
  }

  handleReadyForQuery(_connection: Connection): void {
    if (!this.#settled) {
      this.#settled = true;
      this.callback?.(null, {
        columns: this.#columns,
        rows: this.#rows,
        empty: this.#empty,
      });
    }
  }
}
