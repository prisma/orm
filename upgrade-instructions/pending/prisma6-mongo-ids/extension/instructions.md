---
changes:
  - id: prisma6-binding-unsupported-type-codec
    summary: |
      `Prisma6TargetBinding`, which a target passes to `prisma6Contract`, no longer has `objectIdCodecId`, because the Prisma 6 MongoDB reader accepts an id of any type that MongoDB allows as `_id`. It requires `unsupportedTypeCodecId` instead: the codec for any BSON value, which a field of type `Unsupported("...")` gets.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bobjectIdCodecId\b'
---

## `prisma6-binding-unsupported-type-codec`

This applies only to a target that builds its own binding for `prisma6Contract` from `@prisma/orm-family-mongo/contract-prisma6/provider`. A target that passes `prisma6MongoBinding` needs no change.

```ts
// Before
objectIdCodecId: 'mongo/objectId@1',

// After
unsupportedTypeCodecId: 'mongo/bson@1',
```
