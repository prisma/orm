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

/**
 * The parent of one statement on a held connection or a transaction. It passes everything on to the activity beneath which the statement started, if there is one. But if the statement is sent while a transaction runs that was opened after it, it is finalized with the outcome of that transaction, because the database undoes or keeps it with that one.
 */
export class StatementParent implements ActivityParent {
  readonly activity: ActivityParent['activity'];
  readonly ctx: ActivityParent['ctx'];
  readonly #startedBeneath: ActivityParent | undefined;
  readonly #transactionAtStart: ActivityParent | undefined;
  #child: ActivityChild | undefined;
  #slotInLaterTransaction: ActivityChildSlot | undefined;
  #laterTransactionHasEnded = false;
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
        this.#finalizedWith = result;
        return statement.finalize(result);
      },
    };
    this.#child = child;
    const slot = this.#startedBeneath?.adopt({
      finalize: async (result) => {
        if (!this.#sentInLaterTransaction) await child.finalize(result);
      },
    });
    return {
      statementFailed: () => (this.#slotInLaterTransaction ?? slot)?.statementFailed(),
      transactionAcceptsChildren: () => slot?.transactionAcceptsChildren() ?? true,
      ended: async (own) => {
        if (!this.#sentInLaterTransaction) {
          await (slot === undefined ? child.finalize(own) : slot.ended(own));
          return;
        }
        if (this.#slotInLaterTransaction === undefined)
          await child.finalize({ outcome: 'unknown' });
        else await this.#slotInLaterTransaction.ended(own);
        await slot?.ended(this.#finalizedWith ?? { outcome: 'unknown' });
      },
    };
  }

  /** Call this directly before the driver gets the statement. `running` is the innermost transaction in which the database runs what the driver gets now. */
  sentIn(running: ActivityParent | undefined): void {
    if (running === undefined || running === this.#transactionAtStart) return;
    if (this.#child !== undefined && running.acceptsChildren())
      this.#slotInLaterTransaction = running.adopt(this.#child);
    else this.#laterTransactionHasEnded = true;
  }

  get #sentInLaterTransaction(): boolean {
    return this.#slotInLaterTransaction !== undefined || this.#laterTransactionHasEnded;
  }
}
