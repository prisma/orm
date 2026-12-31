---
type: Position
description: "No error, next action, command output or skill may suggest changing a policy of a database or a ref, not even to tighten it, and not to its owner either."
x-follows-from: [ASM-930728]
---

# Scope

Everything that Prisma 8 tells a user or agent. Naming `migration ref policy` or `--permit-policy-change`, or describing what they do, counts as suggesting it, with four exceptions. Help and reference documentation, such as the README of the command line and the reference in the skill `prisma-8` (POS-42899), may describe both as facts, but not as an answer to a refusal. The skill may say that they are no way past a refusal, and may use the flag on an empty scratch database that is created to rehearse a deploy. And advice repeats the flag in a command to which the user gave it (POS-56954)

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
