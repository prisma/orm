This one needs Will, because it reverses something our docs state as a known limitation, and the recorded decisions do not settle it. (GitHub #30459, TML-4381.)

THE PROBLEM. MongoDB stores binary values with a subtype. Subtype 4 means UUID, and drivers for Java, C# and Python store UUIDs that way. Say another service wrote such a UUID, and our schema declares the field `Bytes`. We read it as its 16 bytes. If the application writes those bytes back, we store plain binary, subtype 0. The value is then no longer equal to the other UUIDs. And `where({ deviceId: bytes })` finds nothing, because we send subtype 0. No error in either case.

WHAT THE DOCS AND CODE SAY. `docs/reference/scalar-types.md` lists this as "one limitation to know about" and says to use `Bson` to keep the subtype. It gives no reason. Prisma 6 did the same: it read any subtype as `Bytes` and wrote 0. `Bson` is not a full way out, because we refuse it on `_id`. Our PostgreSQL side has a `Uuid` type that reads as a string; MongoDB has none. Elsewhere, our MongoDB types refuse a stored value they cannot hold: `Date` refuses one that is not at midnight, `Json` one that is not JSON. The Go and C# drivers refuse other subtypes when reading into plain bytes; Java drops the subtype. I found no report from a user who hit this.

THE OPTIONS.
A. Keep it as documented. Costs nothing. The silent loss stays, which our GA bar rules out ("no known defect silently returns wrong data"), and refusing later would break users.
B. `Bytes` refuses any subtype but 0 on read, and names `Bson`. One pull request. Users with UUIDs lose reads that work today, have no typed way to hold a UUID `_id`, and a filter on the field still finds nothing without an error. From a Prisma 6 schema they must first move to a Prisma 8 one, since that schema cannot say anything but `Bytes`.
C. B, plus a `Uuid` type on MongoDB that reads as a string, as on PostgreSQL, and stores subtype 4. Two pull requests. UUIDs then read, write, filter and work as `_id`. Other subtypes use `Bson`. The Prisma 6 case stays as in B, and the upgrade guide has to say so.

MY RECOMMENDATION is C, with `Uuid` landing first or together with the refusal. The refusal has to come before GA; the type could come later, but without it the refusal takes something away and offers little in return. A check for how often real Prisma 6 applications share a database with a service that writes UUIDs would change my mind towards A for Prisma 6 schemas.

THE QUESTION. Should a MongoDB `Bytes` field stop reading values that are not plain binary, and should MongoDB get a `Uuid` type for the common case?

I have taken this out of my first pull request and carry on with the rest.

One more thing for your plan, not a question for me: a MongoDB contract accepts a one-to-one relation whose key has no unique index. SQL refuses that when the contract is built. I make the include return one of the matches, but requiring the index would break existing contracts, so it has to be decided before GA. It fits the contract project.
