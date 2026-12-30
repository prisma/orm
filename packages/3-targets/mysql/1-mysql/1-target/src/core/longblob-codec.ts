/**
 * `mysql/longblob@1`: bytes stored as `longblob`, read and written as a `Uint8Array`. A row carries the bytes. MySQL writes a blob into JSON as `"base64:type251:…"` and MariaDB as raw bytes, so an include projects the column as `TO_BASE64(v)`, which both servers write as plain base64 with a line break after every 76 characters, and the codec decodes it.
 */

import type { CodecInstanceContext, DataTypeValue } from '@internal/framework-components/codec';
import {
  FunctionCallExpr,
  type ProjectionExpr,
  type SqlCodecCallContext,
  SyncCodecImpl,
} from '@internal/sql-relational-core/ast';
import { MysqlCodecDescriptor } from './codec-descriptor';
import { MYSQL_LONGBLOB_CODEC_ID } from './codec-ids';
import { mysqlLongblob } from './data-types';
import { errorColumnUnreadable, errorColumnUnwritable } from './errors';

const LINE_BREAKS = /\r?\n/g;
const BASE64_CHARACTERS = /^[A-Za-z0-9+/]*={0,2}$/;

function isBase64(text: string): boolean {
  return text.length % 4 === 0 && BASE64_CHARACTERS.test(text);
}

function describeReceived(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

function bytesToWrite(value: unknown, ctx: SqlCodecCallContext): Uint8Array {
  if (value instanceof Uint8Array) return value;
  throw errorColumnUnwritable({
    codecId: MYSQL_LONGBLOB_CODEC_ID,
    received: describeReceived(value),
    column: ctx.column,
    holds: 'bytes, written as a Uint8Array',
    nextActions: [
      {
        kind: 'user-choice',
        label:
          'Pass the bytes as a Uint8Array, such as new TextEncoder().encode(text) for the UTF-8 bytes of text.',
      },
    ],
  });
}

/** A `Uint8Array` that is not a subclass such as Node's `Buffer`, over the same memory. */
function plainBytes(bytes: Uint8Array): Uint8Array {
  return bytes.constructor === Uint8Array
    ? bytes
    : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function bytesOfBase64(text: string, ctx: SqlCodecCallContext): Uint8Array {
  const base64 = text.replace(LINE_BREAKS, '');
  if (isBase64(base64)) return plainBytes(Buffer.from(base64, 'base64'));
  throw errorColumnUnreadable({
    codecId: MYSQL_LONGBLOB_CODEC_ID,
    received: describeReceived(text),
    column: ctx.column,
    notA: 'base64 text',
    reads: "a row's bytes, and in an include the base64 text TO_BASE64 writes",
    nextActions: [{ kind: 'user-choice', label: 'Read the column with its own query.' }],
  });
}

export class MysqlLongblobCodec extends SyncCodecImpl<
  typeof MYSQL_LONGBLOB_CODEC_ID,
  readonly ['equality', 'order'],
  Uint8Array,
  Uint8Array,
  Uint8Array | string
> {
  toWireSync(value: Uint8Array, ctx: SqlCodecCallContext): Uint8Array {
    return bytesToWrite(value, ctx);
  }
  fromWireSync(wire: Uint8Array | string, ctx: SqlCodecCallContext): Uint8Array {
    return wire instanceof Uint8Array ? plainBytes(wire) : bytesOfBase64(wire, ctx);
  }
  fromDataTypeValue(value: DataTypeValue<string>): Uint8Array {
    return plainBytes(Buffer.from(value.value, 'hex'));
  }
  toDataTypeValue(input: Uint8Array): DataTypeValue {
    return this.dataTypeValueOf(Buffer.from(bytesToWrite(input, {})).toString('hex').toUpperCase());
  }
}

export class MysqlLongblobDescriptor extends MysqlCodecDescriptor<void> {
  override readonly dataType = mysqlLongblob.id;
  override readonly codecId = MYSQL_LONGBLOB_CODEC_ID;
  override readonly traits = ['equality', 'order'] as const;
  override readonly paramsSchema = undefined;
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return FunctionCallExpr.of('TO_BASE64', [expression]);
  }
  override factory(): (ctx: CodecInstanceContext) => MysqlLongblobCodec {
    return () => new MysqlLongblobCodec(this, mysqlLongblob);
  }
}

export const mysqlLongblobDescriptor = new MysqlLongblobDescriptor();
