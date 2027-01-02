/** The statements sent on one connection or transaction that the database has not answered. */
export class UnansweredStatements {
  readonly #statements = new Set<() => void>();
  readonly #waits = new Set<{ readonly statements: Set<() => void>; readonly wake: () => void }>();

  /** Records a statement; the returned callback records its answer, and ignores later calls. */
  begin(): () => void {
    const answer = () => {
      if (!this.#statements.delete(answer)) return;
      for (const wait of this.#waits) {
        if (wait.statements.delete(answer) && wait.statements.size === 0) {
          this.#waits.delete(wait);
          wait.wake();
        }
      }
    };
    this.#statements.add(answer);
    return answer;
  }

  get active(): boolean {
    return this.#statements.size > 0;
  }

  /** Resolves when the statements that are unanswered now have been answered. Statements sent later do not hold it up. */
  answered(): Promise<void> {
    if (!this.active) return Promise.resolve();
    return new Promise((wake) => this.#waits.add({ statements: new Set(this.#statements), wake }));
  }
}
