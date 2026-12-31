import type {
  ActivityChild,
  ActivityChildSlot,
  ActivityFinalizedResult,
  ActivityParent,
} from '@internal/framework-components/runtime';
import { blindCast } from '@internal/utils/casts';

const noParent = blindCast<
  Pick<ActivityParent, 'activity' | 'ctx'>,
  'a statement without a parent has no parent context, and the framework reads the context of a parent only if it is there'
>({ activity: { kind: 'connection' }, ctx: undefined });

/** A transaction whose `BEGIN` or `SAVEPOINT` the driver has got. */
export interface RunningTransaction {
  readonly activity: ActivityParent | undefined;
  /** Whether the `BEGIN` or `SAVEPOINT` failed, so that the database ran nothing in this transaction. */
  readonly startFailed: boolean;
}

/** The `COMMIT`, `RELEASE` or `ROLLBACK` of a transaction, from the moment when the driver gets it. */
export interface EndOnDatabase {
  readonly outcome: 'pending' | 'succeeded' | 'failed';
}

/** Where the database runs what the driver gets now. */
export interface PlaceOnDatabase {
  /** The innermost transaction that runs, apart from one whose end the driver has already got. */
  readonly running: RunningTransaction | undefined;
  /** The transaction around `running`, in which the database runs the statement if the `BEGIN` or `SAVEPOINT` of `running` is refused. For a `BEGIN`, that is an earlier transaction on the connection that may still be open, because its `COMMIT` failed and nobody rolled it back. Read it only when the statement has ended. */
  readonly around: RunningTransaction | undefined;
  /** Set while the driver has got the end of a transaction and hasn't answered it. If the end fails, that transaction still runs. */
  readonly ending: EndOnDatabase | undefined;
}

/** The place while a `BEGIN` is under way. `placeBefore` tells which earlier transaction on the connection may still be open then. */
export class PlaceDuringBegin implements PlaceOnDatabase {
  readonly running: RunningTransaction;
  readonly ending = undefined;
  readonly #placeBefore: (() => PlaceOnDatabase) | undefined;

  constructor(running: RunningTransaction, placeBefore: (() => PlaceOnDatabase) | undefined) {
    this.running = running;
    this.#placeBefore = placeBefore;
  }

  get around(): RunningTransaction | undefined {
    return this.#placeBefore?.().running;
  }
}

/**
 * The parent of one statement on a held connection or a transaction. It passes everything on to the activity beneath which the statement started, if there is one.
 *
 * But a middleware hook or a codec can keep the statement back until somebody has opened another transaction there. The database then undoes or keeps the statement with that transaction, so the statement is finalized with its outcome:
 *
 * - A statement that started in a transaction is finalized when the later one, a savepoint in it, has its outcome.
 * - One that started outside any transaction isn't kept waiting. If the later transaction hasn't ended when the statement has, the statement is finalized `unknown`. A middleware may end that transaction only when the statement is finalized.
 */
export class StatementParent implements ActivityParent {
  readonly activity: ActivityParent['activity'];
  readonly ctx: ActivityParent['ctx'];
  readonly #startedBeneath: ActivityParent | undefined;
  readonly #transactionAtStart: ActivityParent | undefined;
  #child: ActivityChild | undefined;
  #place: PlaceOnDatabase | undefined;
  #sentIn: RunningTransaction | undefined;
  #slotInLater: ActivityChildSlot | undefined;
  #finalizedWith: ActivityFinalizedResult | undefined;

  constructor(
    startedBeneath: ActivityParent | undefined,
    transactionAtStart: ActivityParent | undefined,
  ) {
    this.#startedBeneath = startedBeneath;
    this.#transactionAtStart = transactionAtStart;
    this.activity = (startedBeneath ?? noParent).activity;
    this.ctx = (startedBeneath ?? noParent).ctx;
  }

  acceptsChildren(): boolean {
    return this.#startedBeneath?.acceptsChildren() ?? true;
  }

  adopt(statement: ActivityChild): ActivityChildSlot {
    const child: ActivityChild = {
      finalize: (result) => {
        this.#finalizedWith ??= result;
        return statement.finalize(result);
      },
    };
    this.#child = child;
    const slot = this.#startedBeneath?.adopt({
      finalize: async (result) => {
        if (!this.#ranInLater) await child.finalize(result);
      },
    });
    return {
      statementFailed: () =>
        (this.#ranInLater ? (this.#slotInLater ?? slot) : slot)?.statementFailed(),
      transactionAcceptsChildren: () => slot?.transactionAcceptsChildren() ?? true,
      ended: async (own) => {
        if (this.#cannotTell()) {
          await child.finalize({ outcome: 'unknown' });
          await slot?.ended({ outcome: 'unknown' });
          return;
        }
        await this.#slotInLater?.ended(own);
        if (!this.#ranInLater) {
          await (slot === undefined ? child.finalize(own) : slot.ended(own));
          return;
        }
        if (this.#transactionAtStart === undefined || this.#slotInLater === undefined)
          await child.finalize(this.#finalizedWith ?? { outcome: 'unknown' });
        await slot?.ended(this.#finalizedWith ?? { outcome: 'unknown' });
      },
    };
  }

  /** Call this directly before the driver gets the statement, and only if it does. */
  sentIn(place: PlaceOnDatabase): void {
    this.#place = place;
    const { running } = place;
    const later = running?.activity;
    if (later === undefined || later === this.#transactionAtStart) return;
    this.#sentIn = running;
    // After a failed COMMIT or a timeout, the transaction may still run on the database although it takes no more children.
    if (this.#child === undefined || !later.acceptsChildren()) return;
    const child = this.#child;
    this.#slotInLater = later.adopt({
      finalize: async (result) => {
        if (this.#ranInLater) await child.finalize(result);
      },
    });
  }

  /** Whether the statement may have run in a transaction that this one doesn't report to. */
  #cannotTell(): boolean {
    if (this.#place === undefined) return false;
    const { running, ending } = this.#place;
    // Databases answer in order, so the end has its outcome by now. If not, don't wait for it.
    if (ending !== undefined && ending.outcome !== 'succeeded') return true;
    if (running?.startFailed !== true) return false;
    const { around } = this.#place;
    return around !== undefined && around.activity !== this.#transactionAtStart;
  }

  /** Whether the database ran the statement in a transaction that was opened after it. */
  get #ranInLater(): boolean {
    return this.#sentIn !== undefined && !this.#sentIn.startFailed;
  }
}
