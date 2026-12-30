import { type AddressInfo, connect, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

/** A message of the server, by what it answers. `ready` is `ReadyForQuery`, with which PostgreSQL ends its answers to each message. */
export type Answer = 'BEGIN' | 'statement' | 'ready' | 'error' | 'ROLLBACK';

export type Change =
  | { readonly does: 'nothing' }
  | { readonly does: 'lose the BEGIN on the way to the server' }
  | { readonly does: 'cut'; readonly at: 'the first statement' | 'the ROLLBACK' }
  | { readonly does: 'lose' | 'double'; readonly answer: Exclude<Answer, 'error'> }
  /** What follows the added message comes a little later, when pg has already gone on to something else. */
  | { readonly does: 'add ReadyForQuery before'; readonly answer: 'BEGIN' | 'statement' }
  /** The proxy makes up the early answer to the `BEGIN`, because PostgreSQL sends the real one only when the statement is done. */
  | { readonly does: 'answer the BEGIN at once, and add ReadyForQuery before the statement' };

const READY_FOR_QUERY = Buffer.from([0x5a, 0, 0, 0, 5, 0x49]);
const BEGIN_ANSWER = Buffer.from('C\0\0\0\nBEGIN\0', 'latin1');
const AFTER_ADDED_READY_MILLIS = 20;

const lengthOf = (messages: Buffer, at: number) => messages.readUInt32BE(at + 1) + 1;

/** Takes the Parse, the Bind and the Execute of the `BEGIN` out of the message with the first statement. */
function withoutBegin(message: Buffer): Buffer {
  let at = 0;
  for (let taken = 0; taken < 3; taken++) at += lengthOf(message, at);
  return message.subarray(at);
}

function answerIn(message: Buffer): Answer | undefined {
  const type = String.fromCharCode(message[0] ?? 0);
  if (type === 'Z') return 'ready';
  if (type === 'E') return 'error';
  if (type !== 'C') return undefined;
  const tag = message.toString('latin1', 5, message.length - 1);
  return tag === 'BEGIN' || tag === 'ROLLBACK' ? tag : 'statement';
}

export interface AnswerChangingProxy {
  readonly url: string;
  /** From now on, records the answers that the client gets, and changes them once. */
  change(change: Change): void;
  /** The answers to the message with the first statement, as the client got them. */
  answers(): readonly Answer[];
  /** From now on, passes every message on unchanged and records nothing. */
  stopChanging(): void;
  close(): void;
}

/** Stands between a client and a PostgreSQL server, and changes single messages. */
export async function startAnswerChangingProxy(serverUrl: string): Promise<AnswerChangingProxy> {
  const url = new URL(serverUrl);
  const upstreamAddress = { port: Number(url.port || 5432), host: url.hostname };
  let change: Change | undefined;
  let answers: Answer[] = [];
  let rollbackSent = false;
  let done = false;

  const changed = (message: Buffer): readonly Buffer[] => {
    const answer = answerIn(message);
    if (change === undefined || answer === undefined) return [message];
    const aboutRollback = 'answer' in change && change.answer === 'ROLLBACK';
    if (done || rollbackSent !== aboutRollback) return [message];
    if ((change.does === 'lose' || change.does === 'double') && change.answer === answer) {
      done = true;
      return change.does === 'lose' ? [] : [message, message];
    }
    if (change.does === 'add ReadyForQuery before' && change.answer === answer) {
      done = true;
      return [READY_FOR_QUERY, message];
    }
    if (change.does === 'answer the BEGIN at once, and add ReadyForQuery before the statement') {
      if (answer === 'BEGIN') return [];
      done = true;
      return [READY_FOR_QUERY, message];
    }
    return [message];
  };

  const proxy = createServer((client) => {
    const upstream = connect(upstreamAddress);
    let sent = Promise.resolve();
    const sendToClient = (message: Buffer) => {
      sent = sent.then(async () => {
        const answer = answerIn(message);
        if (change !== undefined && !rollbackSent && answer !== undefined) answers.push(answer);
        client.write(message);
        if (message === READY_FOR_QUERY) await sleep(AFTER_ADDED_READY_MILLIS);
      });
    };
    client.on('data', (data: Buffer) => {
      if (change === undefined) return void upstream.write(data);
      const first = data.includes('BEGIN');
      if (data.includes('ROLLBACK')) rollbackSent = true;
      const cuts = change.does === 'cut' && change.at;
      if ((cuts === 'the first statement' && first) || (cuts === 'the ROLLBACK' && rollbackSent)) {
        client.destroy();
        upstream.destroy();
        return undefined;
      }
      if (
        first &&
        change.does === 'answer the BEGIN at once, and add ReadyForQuery before the statement'
      ) {
        sendToClient(BEGIN_ANSWER);
      }
      const loses = first && change.does === 'lose the BEGIN on the way to the server';
      return void upstream.write(loses ? withoutBegin(data) : data);
    });
    let received: Buffer = Buffer.alloc(0);
    upstream.on('data', (data: Buffer) => {
      received = Buffer.concat([received, data]);
      while (received.length >= 5 && received.length >= lengthOf(received, 0)) {
        const length = lengthOf(received, 0);
        for (const message of changed(received.subarray(0, length))) sendToClient(message);
        received = received.subarray(length);
      }
    });
    client.on('error', () => undefined);
    upstream.on('error', () => undefined);
    client.on('close', () => upstream.end());
    upstream.on('close', () => client.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  url.hostname = '127.0.0.1';
  url.port = String((proxy.address() as AddressInfo).port);

  return {
    url: url.href,
    change: (next) => {
      change = next;
      answers = [];
      rollbackSent = false;
      done = false;
    },
    answers: () => answers,
    stopChanging: () => {
      change = undefined;
    },
    close: () => void proxy.close(),
  };
}
