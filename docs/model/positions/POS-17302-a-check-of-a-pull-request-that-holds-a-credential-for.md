---
type: Position
description: "A check of a pull request that holds a credential for production must run only where the code of the pull request is trusted, and not for pull requests from forks."
---

# Scope

What documentation and skills tell users about such a check, for example one with `db migrate --dry-run`, on every target. The code of the pull request could use the credential. The rule applies to every pipeline that previews a deploy

# Presented in

* [What a script can rely on](../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
