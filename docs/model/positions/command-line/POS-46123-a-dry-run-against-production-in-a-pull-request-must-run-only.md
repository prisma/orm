---
type: Position
description: "A dry run against production in a pull request must run only for code that the team trusts, and never for a pull request from a fork."
---

# Scope

Every pipeline that previews a deploy, because the job holds a credential for production, and the code of the pull request could use it

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
