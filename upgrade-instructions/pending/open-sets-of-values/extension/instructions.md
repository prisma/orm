---
changes:
  - id: extension-middleware-handles-later-activities
    summary: |
      A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is `'%future added value'`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `'%future added value'` only stands for a later kind in the type; at run time that kind has its own name, such as `connection`, so comparing with it never matches.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:activity(?:Started|Ended|Finalized)|onQuery|onExecute|onActivity|onRow|beforeEncode)\s*[(:]'
---
