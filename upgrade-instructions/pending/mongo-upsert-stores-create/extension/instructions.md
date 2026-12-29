---
changes:
  - id: mongo-upsert-is-a-pipeline
    summary: |
      Middleware for MongoDB sees another command for the ORM's `upsert`: an update pipeline in place of `$set` and `$setOnInsert`, sent a second time after a duplicate-key error. An `upsert` can no longer `pull` a value that a codec encodes to a document or a regular expression.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'findOneAndUpdate'
        - '\$setOnInsert'
        - '\bcommand\??\.update\b'
        - '\bintercept\b'
        - '\bonRow\b'
        - 'activityEnded'
        - 'beforeEncode'
        - '\bmongoCodec\b'
---

## `mongo-upsert-is-a-pipeline`

This applies to middleware that runs on MongoDB, and to codecs that encode a value to a document or a regular expression (see the end). The code still compiles. The ORM's `upsert` still sends one `findOneAndUpdate` command with `upsert: true`, but most of them now have another form:

- **`command.update` is an array.** It was usually a document such as `{ $set, $setOnInsert }`; now it is a pipeline with one `$addFields` stage, in which each field is a `$cond` of the value for an insert and the value for an update. Only an `upsert` whose `update` changes nothing still sends `{ $setOnInsert }`. Code that reads `command.update.$set` in `intercept` or `onRow` finds nothing there. Check `Array.isArray(command.update)` first. To change values, use `params.entries()` and `params.replaceValue(...)` in `beforeEncode`, which work for both forms.
- **`params.entries()` holds the values of the filter, of `create` and of `update`**, also for a field that `create` and `update` both set. A `null` is sent as it is and has no entry. An entry has a `value`, a `codecId` and the `ref` that `replaceValue` takes, and does not say which field or which of the three it belongs to. A change that depends on the value or the codec alone, such as encrypting every value of one codec, has to be made to every entry that matches, not only to the first. A change meant for one field, or for written values only, cannot be made this way: a filter that holds the same value would change too, and the `upsert` could match another document.
- **A filter that names `_id` has an extra condition**, `prisma_upsert_inserting: null`, unless `update` changes nothing. The `$addFields` stage then also has an entry for that field, `'$$REMOVE'`, which is not a `$cond`. The condition and that entry are both part of how `upsert` tells an insert from an update: leave both in place. The field is never stored or returned, so leave it out of what you show to users.
- **One `upsert` can be two statements.** After the server refuses the command with a duplicate-key error (code 11000), the ORM sends it once more. Middleware sees a statement that failed, and then a second one. Do not report the first as a failed operation of the application, or count the two as two upserts. A duplicate-key error that your middleware itself throws goes to the caller, and nothing is sent again, because the document may already be stored.

This concerns the author of a codec: an `upsert` that finds a document can no longer `pull` a value that your codec encodes to a document or a regular expression. MongoDB's `$pull` uses such a value as a condition, which the pipeline cannot do. When the command compares an item of the list with the value, the server refuses it, with a message that contains `upsert() cannot apply pull to`, and changes nothing. With an empty or absent list there is nothing to compare, and the `upsert` succeeds. In a member of an embedded document, only a regular expression is refused. Use `updateFirst` for such a `pull`, which inserts nothing when no document matches, or set the whole field.
