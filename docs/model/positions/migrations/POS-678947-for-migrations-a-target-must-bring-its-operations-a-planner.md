---
type: Position
description: "For migrations, a target must bring its operations, a planner, a runner, the function that derives a schema from a contract, the one that recognizes changes of access, the one that compares a schema with a contract, and the tables for Prisma ORM's own records."
x-follows-from: [POS-83604]
---

# Scope

Every target. The operations come with the functions with which authors write them, and the tables with the migrations that create them. The adapter brings the code behind the interfaces of the runner (POS-11150). A target may take parts from its family or from another target of it (POS-64716). For a SQL database, POS-40031 lists all parts of a target, those for migrations included

# Presented in

* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
