---
type: Position
description: "A team that uses MongoDB has to make sure that its deploys run one after the other, because no lock keeps two runs apart there."
x-follows-from: [POS-32592]
---

# Scope

MongoDB. If the migrations change the contract, the run that writes the signature second fails, and Prisma ORM doesn't repeat it. A change of data can be made twice, even with a `check`

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
