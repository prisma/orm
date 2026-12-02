# #30766 fix(client): retry transient Accelerate failures in RemoteExecutor

Base `v7`, author `SahinurDEV`, opened 2026-10-19, signed off, mergeable.

**What it changes.** Restores the Prisma 6 retry for Accelerate requests: `RemoteExecutor#request` retries a `fetch` rejection or a 5xx other than 504 up to 3 times, with 50/100/200 ms jittered backoff and a `warn` log for each retry. Aborted or timed-out requests and every 4xx are not retried.

**Safety.** Runtime code plus a new unit test with a mocked `fetch`. No workflow, script, manifest or lockfile change. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30713 is open, filed by `pueyo5` (not the author), with production numbers (3 errors a week on 6.x, 8 in 90 minutes on 7.x). Matches.
2. Bug in current source: `origin/v7:packages/client/src/runtime/core/engines/client/RemoteExecutor.ts` `#request` makes one `fetch` with no retry. Prisma 6 wrapped query and transaction calls in `withRetry` (`origin/6.19.x:packages/client/src/runtime/core/engines/data-proxy/DataProxyEngine.ts:287,361,438`), so the contributor's parity claim checks out.
3. Right layer: yes.
4. Test: 12 unit tests, 8 fail without the change per the author. Not executed, needs CI.
6. Same mistake elsewhere: none; this is the only remote executor.
7. Not applicable.

**The open question.** The retry also replays writes and `/transaction/start`. After a network error or a 5xx the client cannot tell whether the server already ran the request, and there is no idempotency key, so a write can run twice and a repeated start can leave a stray transaction open until it times out. Prisma 6 had the same risk. The contributor asked us to choose between (a) Prisma 6 parity, as written, or (b) retry only reads, commit and rollback. Nobody on the team has answered since 2026-10-19.

**Verdict: Blocked on us, needs Will.** The code is careful and the regression is real. What remains is a product decision about replaying non-idempotent requests to Accelerate, which someone who knows the Query Plan Executor's 5xx behaviour should confirm. My recommendation: take (a). It restores behaviour users had for years and the issue calls the loss a regression; (b) would ship a third behaviour neither 6 nor 7 had, and would leave most of the reported `other side closed` errors (on writes) unfixed.

**Draft reply (once decided, for option a):**
> Thank you for this, and sorry for the slow answer. We'll keep the Prisma 6 behaviour, retries on every endpoint, since that is what users relied on before the move to the client engine. We're approving CI now and will review the rest.
