# Published packages: reviewing API changes

Every package in this folder is published. Each has a generated `api.txt` beside its `package.json`, which lists everything a user can import from it: one line for each export of each import path, and one for each of its members. A pull request that changes what users can import changes these files. How the checks work, and how a contributor fixes a failure, is in `docs/Public API Compatibility.md`.

## Why you look closely

A pull request can harm users in two ways without anyone meaning to. The promise this protects, and the checks, are in the decision record `docs/architecture docs/adrs/ADR 336 - CI finds breaking and accidental API changes against the last release.md`.

- **An accidental addition.** Once a release exports something, users can depend on it, and removing it later is a break. Every new line in an `api.txt` adds to what we must keep.
- **A break.** A removed export, a narrower parameter, a wider return type, or a new required member on an interface that users implement stops existing code compiling.

CI already checks that the lists match the code, that the description names each changed export, and that code written against the last release still compiles. It fails on every break that is not recorded as deliberate. What CI cannot judge is whether a change is one we want. That is your review.

An API that may still change has its maturity level at the start of its name: `ea_`, `preview_` or `rc_`, capitalised on a type or class, as in `Ea_Search`. CI lets such an API break, unless [`kept-level-names.json`](kept-level-names.json) lists it: those names are kept until the next major version ([ADR 330](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#which-versions-of-each-other-our-packages-accept)).

## An `api.txt` change

For each added export or member:

- Is it meant for users, to be kept until the next major version? If it exists only so another of our packages can reach it, it should not be exported from a package users depend on. Say so.
- Is its level right? An API that may still change belongs under a name that starts with a level.
- Is a new member on an interface that users implement optional, with the old behaviour when it is missing? A required one breaks every implementation.

For each removed or changed line:

- Does the name of the export or member carry a level? Then the change is allowed, unless `kept-level-names.json` lists it. Say so.
- Is it an old name left by a promotion, such as a deprecated `ea_search` beside `search`? That name must be kept until the next major version, and removing it is a break.
- Otherwise, is the break recorded with a reason in the package's `api-breaks.json`, and will the release notes name it?
- Did a set of values listed as `input` in [`value-sets.json`](value-sets.json) only gain a value? If CI names the value under "Further values of input sets", it needs no record. If CI reports breaks for it instead, they need records like any other break. CI trusts the list, so check that users really only pass the set's values to us. If we also hand one to them, in a result, an error or a callback, a further value can break their code ([A further value of an input set](../../docs/Public%20API%20Compatibility.md#a-further-value-of-an-input-set)).
- Did the line change only because a `(not exported)` type was renumbered (`Options_2`), or a third-party type gained its package prefix? That is not an API change. Say so, so nobody spends time on it.

The description's `## API changes` section must name each changed export and say why. If a reason does not match the change, say so.

## A change to a record

Four files hold records: a package's `api-breaks.json`, `packages/9-public/removed-packages.json`, `examples/last-release-errors.json`, and `packages/9-public/removed-error-codes.json`. Each record accepts one thing CI would otherwise fail on. A new record is a decision to let it through, so review it as one.

- **`kind: break`** breaks users' code. Is the reason one a user would accept, and is the break in the release notes?
- **`kind: allowed`** claims the promise permits the change. Either it is safe for users: a new optional property that fails an example app's exact type assertion, or a wider return type on a method of an interface that users only implement. Or it breaks only an API with a level that CI cannot recognise as one, such as a member named `preview_run`. Check which, and that it is true. A member that [`kept-level-names.json`](kept-level-names.json) lists is promised for the major version, so its break is never `allowed`. A name leaves that list only in a new major version, also when no extension uses it any more: earlier releases of the extension still do. A record that calls a real break allowed hides it from users.
- **A record replaced with a new `fingerprint`** means the export, or a type it uses, changed again. The new record covers whatever the job reports now, which may be a different break behind the same message. Look at the break the job reports for the current code, not only at the reason, which is often copied unchanged.
- **A record in `examples/last-release-errors.json` replaced with a new `message`** means the app's error changed. Compare the new message with the old one, and check that the reason still fits.
- **A record in `removed-error-codes.json`** removes an error code users may match on. Within a major version the policy does not allow that for a code something GA raises, so the record must be for a deliberate break in a new major, or for a code that only something below GA raises. Is the reason one a user would accept? If `replacedBy` names a code, is that the code now raised for the same failure? Do the release notes name the removal?
- **A removed record** means the break it covered is gone, or a newer release has become the last release. Both are fine.

When you cannot tell whether users implement a type or only receive it, ask. Do not guess.
