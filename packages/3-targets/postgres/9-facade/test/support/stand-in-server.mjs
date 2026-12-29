import { EventEmitter } from 'node:events';
import pg from 'pg';

const columnCount = 4;
const readyForQuery = message('Z', Buffer.from('I'));

function message(code, body) {
  const header = Buffer.alloc(5);
  header.write(code);
  header.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([header, body]);
}

function int16(value) {
  const bytes = Buffer.alloc(2);
  bytes.writeInt16BE(value);
  return bytes;
}

function rowDescription() {
  const textTypeAndFormat = Buffer.from('000000000000000000190000ffffffff0000', 'hex');
  const fields = Array.from({ length: columnCount }, (_, index) =>
    Buffer.concat([Buffer.from(`column${index}\0`), textTypeAndFormat]),
  );
  return message('T', Buffer.concat([int16(columnCount), ...fields]));
}

function dataRow(row) {
  const values = Array.from({ length: columnCount }, (_, index) => {
    const value = Buffer.from(`value ${index} of row ${row}`);
    const length = Buffer.alloc(4);
    length.writeInt32BE(value.length);
    return Buffer.concat([length, value]);
  });
  return message('D', Buffer.concat([int16(columnCount), ...values]));
}

/** The socket of a server that answers every statement with parameters with the same rows. */
class StandInSocket extends EventEmitter {
  writable = true;
  #answer;

  constructor(rowCount) {
    super();
    this.#answer = Buffer.concat([
      message('1', Buffer.alloc(0)),
      message('2', Buffer.alloc(0)),
      rowDescription(),
      ...Array.from({ length: rowCount }, (_, row) => dataRow(row)),
      message('C', Buffer.from(`SELECT ${rowCount}\0`)),
      readyForQuery,
    ]);
  }

  setNoDelay() {}

  connect() {
    setImmediate(() => this.emit('connect'));
  }

  write(bytes) {
    const code = String.fromCharCode(bytes[0]);
    const isStartup = code === '\0';
    if (isStartup) this.#send(Buffer.concat([message('R', Buffer.alloc(4)), readyForQuery]));
    if (code === 'S') this.#send(this.#answer);
    return true;
  }

  end() {
    this.emit('close');
  }

  #send(bytes) {
    setImmediate(() => this.emit('data', bytes));
  }
}

/** A client of `pg` itself, connected to a stand-in server that answers with `rowCount` rows. */
export async function clientOfStandInServer(rowCount, options = {}) {
  const client = new pg.Client({
    ...options,
    stream: () => new StandInSocket(rowCount),
    ssl: false,
  });
  await client.connect();
  return client;
}
