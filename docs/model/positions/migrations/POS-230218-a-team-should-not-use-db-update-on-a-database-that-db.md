---
type: Position
description: "A team should not use `db update` on a database that `db migrate` has to change later, because it can bring the database to a contract at which no migration starts or ends."
x-follows-from: [POS-62109]
---

# Scope

Every target. The exceptions are the database on which somebody develops, because the migration is planned in the end, a database whose schema has drifted, to bring back what is missing, and one outside the migration graph, to bring it to the contract that it should have

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
