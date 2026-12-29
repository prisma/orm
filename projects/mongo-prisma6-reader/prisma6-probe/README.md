# What Prisma 6.19.3 does on MongoDB

Evidence for [the spec](../spec.md), run on 2026-12-24 against MongoDB 8. `main.prisma` is pushed and used by `run.js`; `output.txt` is the result. The schemas in `validate-only/` were run through `prisma validate`; the results are in `validate-output.txt`, and those of the two `unsup*` schemas in `output.txt`.

To run it, start a one-member replica set in a container and run `go.sh` in a Node 24 container that shares its network, with this folder mounted at `/in`.

`refusals/` holds the evidence for the reader's messages, run the same way with its own `go.sh`. `validate.js` runs `prisma validate` on one small schema per claim, and `run.js` stores and reads documents with an id of each type, an ignored id, optional generated fields and `Unsupported` fields. `refusals/output.txt` is the result, and the documents of the integration test (`test/integration/test/mongo/prisma6-source/ids`) come from it.

`referential-actions/` holds the evidence for the warning about `onDelete` and `onUpdate`, run the same way. The Prisma 6 client refuses a delete or key change under `NoAction` as it does under `Restrict` (P2014), on required and optional keys and on self-relations. It also performs the actions of relation fields and models marked `@ignore`. With nothing written, it refuses the delete when any field of a compound key is required, and clears the key when all are optional. A delete that is refused changes nothing, also when it would cascade and the document that refuses it is one level down. `chains/` has the longer chains: a cascade goes on through an `@@ignore` model; a `SetNull` counts as a key change for a relation that refers to the cleared key; `Restrict` and `NoAction` refuse the delete even when the referring document would be deleted too; a key change to a taken value, and a delete of a missing document, change nothing. `updated-at/` shows that a `SetNull` in a delete and a `Cascade` of a key change leave the `@updatedAt` field of the related documents alone.

`ignored-relation-side/` holds relations with `@ignore` on one side only, one-to-many and one-to-one: the client has none of them on either side.

`optional-relations/` holds an optional relation over a required key and the two edits our message offers: the client refuses to delete the owner (P2014) until the key is optional, and an include fails over a missing owner once the relation is required. In a one-to-one relation the optional key is unique, so the delete of a second owner fails.

`id-lists/` holds the evidence for relations over a list of ids, run the same way: which forms `prisma validate` accepts, the documents the client stores, a mapped list, an ignored side, and a single relation field over a list. The integration test in `test/integration/test/mongo/prisma6-source/id-lists` uses its documents.

`key-type-actions/` holds what the client does when a document is deleted that others refer to with a text key, whether a `Bytes` key works, and the repair of a mapped id list in two passes. Run it the same way.

`key-directions/` holds an ObjectId key to a text and to a `Bytes` id, a relation whose other side is `@ignore`, a key that is not the text of an ObjectId among others, and a mapped id list whose other side is `@ignore`.

`nested-indexes/` pushes one schema for each form of an index on a field inside a composite type, and on the id, and prints the indexes MongoDB then has. `journey.js` pushes the whole schema of the end-to-end test (`prisma6-nested-indexes.prisma` in the fixtures of `mongo-cli-journeys`, copied to `journey.prisma`), and `journey-output.txt` is the result.

## How common each construct is

`count-refusals.py` scans a folder of schemas as text. It ran on 180 schemas with `provider = "mongodb"`, from the first 200 results of a GitHub code search for that text in `schema.prisma`, duplicates removed. They are mostly small applications (median 4 models, 6 schemas with 10 or more), so read the shares as a rough guide.

| Construct | Schemas |
| --- | --- |
| Literal default | 81 (45%) |
| `onDelete` or `onUpdate` on a relation to another model | 66 (36%) |
| Id that is not an ObjectId | 28 (15%) |
| `uuid()`, `cuid()` or similar default | 19 (10%) |
| Many-to-many by id lists | 11 (6%) |
| Optional `now()` or `@updatedAt` | 10 (5%) |
| Default in a composite type | 3 (1%) |
| One-to-many self-relation | 1 |
| Index inside a composite type, `Unsupported`, `@map` in a composite type, `@db.Timestamp` | 0 |

The types of the ids, counted by `count-id-types.py` in the same folder. It prints `180 schemas, 684 ids: {'String @db.ObjectId': 587, 'String': 97}`, so none of the ids is `Bytes`.

A relation between a text key and an ObjectId id, counted by `count-key-types.py`: 11 schemas (6%), 22 relations of 436. In 5 of them it is the `userId` of an `Account` or `Session` model, copied from a sign-in library.

What the reader does with them, counted on 2026-12-29 by loading each file of that folder with `prisma6Contract` and the MongoDB binding: 55 of the 180 give a contract, and 125 are refused. No schema gets `PSL.PRISMA6_MONGO_CONTRACT_INVALID`. In the first count, 128 were refused, and the translations in the spec left 116.

Refused today: 128. Refused with the translations in the spec: 116. If literal defaults were read too: 69.
