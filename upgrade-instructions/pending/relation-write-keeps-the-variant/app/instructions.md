---
changes:
  - id: relation-write-keeps-the-variant
    summary: |
      In the SQL ORM client, when the discriminator of a polymorphic model is also a foreign key, a relation callback can no longer give a row another variant. A `create` or `connect` on that relation, or from the row it points to, that would store another discriminator throws `ORM.FIELD_IMMUTABLE`, and the write is rolled back. It used to store the row as another variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.\s*(?:connect|create)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:connect|create)[''"]\]'
---

## `relation-write-keeps-the-variant`

This applies only when a polymorphic model's discriminator is a foreign key: the field that `@@discriminator(...)` names is also in the `fields` of a `@relation`. If the schema has no such model, there is nothing to do. In this example `Event.type` is the discriminator and points to `EventType.name`:

```ts
// Before: stored a row of type "rollback" from a create of a deploy
await db.orm.public.Deploy.create({
  target: 'eu',
  eventType: (eventType) => eventType.connect({ name: 'rollback' }),
});

// After: the variant sets the discriminator, which is the key
await db.orm.public.Deploy.create({ target: 'eu' });
```

The compiler reports nothing. In the files matched by `detection`, find the writes that use that relation, from either side, and change them:

- In a create through a variant, leave the relation out. A callback that connects or creates the variant's own value still works: keep a `create` where the call has to store that row, such as the event type `deploy`, first.
- In an update of the polymorphic model without `variant(...)`, any `connect` or `create` on the relation throws. Call `variant(value)` first if it links the row to its own type, and otherwise remove it: a row cannot change its variant this way.
- In a write from the other side, such as an `updateFirst` of `EventType` with `events: (events) => events.connect(...)`, call `events.variant(value)` with the value of the row being updated. Without `variant(...)`, or with another value, it throws.

Rows stored as the wrong variant before the upgrade stay as they are. If the application used such a call, tell the user, so that they can look for rows whose discriminator does not match their other fields, or rows of a variant's own table whose base row has another discriminator.
