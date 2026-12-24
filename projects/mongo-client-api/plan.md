# Plan

Spec: [spec.md](./spec.md). Coordinator: ragnar-94.

Merge policy: the MongoDB GA coordinator judges each pull request and takes it to Will; it stays a draft until then.

| Slice | Outcome | Spec | Depends on | State |
| --- | --- | --- | --- | --- |
| 1. Upsert | `upsert` inserts what `create` says | 1, 7 | – | Not started |
| 2. Client | `runtime()` is direct and cannot be closed by its caller; one URL option; the client type's new name | 2, 3, 4 | – | Not started |
| 3. Collection type | The class, its type state and row, and writes that need a filter | 5 | 1 | Not started |
| 4. Custom classes | The `collections` option | 5 | 2, 3 | Not started |
| 5. Embedded filters | Embedded documents, lists of them and unions are typed in `where` | 6 | 3 | Not started |
| 6. Names | What the answer says, and TML-4377 | 8 | the answer | Waiting |

Slices 1 and 2 run side by side: one is in the ORM package, the other in the facade. Slice 3 rewrites the signatures in `collection.ts`, so it follows slice 1. Slice 6 edits every call in the docs and examples, so if the answer comes early it still goes after the slice in flight.

Each slice carries its own upgrade instructions, API records and doc changes. Each runs the test files it touches, plus typecheck and lint for its packages; CI runs the rest. Slice 1 first adds the integration tests for every update operator, because they test the assumption it rests on. Slice 3 records the type instantiation counts in its pull request.

Close-out: manual QA of the examples on a real server, the project's folder deleted, TML-3427 and PRS-153 closed, and a note on TML-2213 that types were matched without a shared base class.
