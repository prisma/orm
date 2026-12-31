---
type: Position
description: "In CI, the commands must report nothing to Prisma and print no notice about it."
---

# Scope

Every command, in the CI services that the commands recognize by their environment variables, unless `CI` is `false`. Such a variable doesn't count if it stands only in a `.env` file. If a service isn't recognized, `PRISMA_DISABLE_TELEMETRY=1` or `DO_NOT_TRACK=1` helps

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Telemetry](../../../design/subjects/command-line/telemetry.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
