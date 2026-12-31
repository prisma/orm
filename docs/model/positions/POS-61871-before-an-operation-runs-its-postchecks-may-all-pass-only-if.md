---
type: Position
description: "Before an operation runs, its postchecks may all pass only if its full effect is already there."
---

# Scope

Every operation on every target, because the runner skips an operation that has postchecks, if they all pass beforehand. Where the full effect cannot be checked, ADR 038 says which weaker check is allowed, and that the comparison at the end of the run finds most of what the checks miss
