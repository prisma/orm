# Our policy on new features

This policy applies to Prisma 8. What Prisma 7 accepts is in [Supported versions](./versioning.md#supported-versions).

**A new feature needs a decision in our governing documents.** A feature is anything that users can do after a change and couldn't do before, also in [Early Access](./versioning.md#maturity-levels).

The governing documents say what Prisma ORM should be, how it is built and how it may change:

- the [vision](../design/00-purpose/vision.md) and the other design docs in [`docs/design/`](../design/README.md)
- the [Architecture Overview](../Architecture%20Overview.md) and the architecture docs in [`docs/architecture docs/`](../architecture%20docs/), with the [Architecture Decision Records](../architecture%20docs/ADR-INDEX.md) (ADRs)
- the policies in [`docs/oss/`](./README.md)
- the [CLI Style Guide](../CLI%20Style%20Guide.md), [Error Handling](../Error%20Handling.md) and [the MongoDB user promise](../reference/mongodb-user-promise.md)

Other guides, the rest of the reference documentation, READMEs and release notes only describe the product, and the specs and plans in [`projects/`](../../projects/README.md) describe work in progress. A decision that is only in one of those, or in a comment on an issue or a pull request, isn't enough.

The pull request that adds a feature can also add the decision. One sentence in a document that already exists is enough, if it says that Prisma ORM should have the feature. A description of how the feature works, a broad aim or an ADR that is only `Proposed` is no decision. Anyone can propose the sentence, and a [maintainer](./governance.md#maintainer-team) decides by approving the pull request that adds it.

**These kinds of changes are no new feature, and need no decision:**

1. corrected or clearer documentation
2. repairs, so that what we have released works as its reference documentation describes
3. code that is easier to understand, to change or to maintain
4. new, faster or more reliable tests
5. messages that say more clearly what is wrong and what to do
6. faster or more reliable ways to build, test, release and maintain the product, including tools that only its maintainers use, as long as users notice nothing and what is released stays the same
7. the same results faster or with less memory
8. updated or safer dependencies
