---
type: Subject Page
title: "MySQL and MariaDB"
description: "How the MariaDB target reuses MySQL's, what differs between the two and in which part each difference stands, and what is the same for both. For example: MariaDB has a target of its own, and isn't an option of MySQL's. How the two differ from other databases in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
x-presents: [POS-83930]
x-belongs-to: /design/subjects/databases.md
---

# MySQL and MariaDB

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

MySQL and MariaDB each have a *target* of their own, which is the support for one database, and both belong to the SQL family. MariaDB descends from MySQL, and its target reuses MySQL's, and replaces only what differs.[^POS-64716] This page says why MariaDB has a target of its own all the same, and then what it replaces ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)). If you use one of the two, [the last section](#neither-rolls-back-a-schema-change-and-an-upsert-matches-any-unique-key) has what to know about both.

[^POS-64716]: **POS-64716.** A target may use another target of its family, and then must not copy its code, but replace only what differs. *Scope:* Every target, such as that of MariaDB, which uses MySQL's. A correction of the one then reaches the other. *Explained in:* [Databases: The SQL databases share one family, and MongoDB has its own](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Databases: Another database needs a new target, and sometimes a new family](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family), [Adding a database](adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself), [The planner and the runner](../migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework)

## MariaDB is a separate target, and not an option of MySQL

A contract names its target, so it says for which of the two databases it was made.[^POS-36459][^POS-83930] If MariaDB were an option of the MySQL target, the contract for a MariaDB database would say `mysql`, and nothing could notice that it is used with the wrong server. Nor could the client find out in time by asking the server: it chooses how to query from the contract, before it connects.[^POS-16049]

[^POS-36459]: **POS-36459.** The contract must name its target. *Scope:* Every contract. MySQL and MariaDB are two targets. *Explained in:* [Principles](../../principles.md#prisma-orm-must-speak-in-your-applications-terms-not-the-databases), [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql)
[^POS-83930]: **POS-83930.** MariaDB must have a target of its own, and not be an option of MySQL's. *Scope:* Every project on MariaDB, so that the contract says for which of the two databases it was made. *Explained in:* [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family)
[^POS-16049]: **POS-16049.** The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database. *Scope:* Every read and write of the ORM client on SQL databases. The number of statements can still depend on the data, for example if an `include` loads each relation with a query of its own and there are very many parents (POS-85905). *Explained in:* [Principles](../../principles.md#explicit-over-implicit-no-hidden-queries-no-silent-fallbacks-no-guesses), [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [Capabilities](capabilities.md#capabilities), [Queries](../queries.md#one-call-of-the-orm-client-can-run-several-plans), [The ORM client: The ORM client](../queries/orm-client.md#the-orm-client), [The ORM client: The ORM client chooses its statements by the contract, not the database](../queries/orm-client.md#the-orm-client-chooses-its-statements-by-the-contract-not-the-database)

So the client for each of the two refuses a contract that was made for the other.[^POS-93258] A project that moves from MySQL to MariaDB emits its contract again.[^POS-250569]

[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Scope:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#contractjson-has-a-canonical-form-so-equal-contracts-have-equal-hashes), [Databases](../databases.md#you-usually-import-one-package-such-as-prismaorm-mysql)
[^POS-250569]: **POS-250569.** Whoever moves an application to another database has to emit its contract again. *Scope:* Every move, also between MySQL and MariaDB. Its models can stay only if they use what the new database has, the type of a column can change, and the calls leave out `public` where the new database has no schemas. For raw SQL and the migrations, there are POS-170154 and POS-559338. *Explained in:* [Databases](../databases.md#postgresqls-target-is-the-reference-that-the-others-follow)

A copy of MySQL's code, or a common base for both, would have cost more:

- **Copies would drift apart,** and each correction would have to be made twice.[^POS-64716]
- **A common base** would be MySQL with a few methods missing. For each later change to MySQL, somebody would first have to decide whether it belongs there. As it is, MariaDB shares whatever it doesn't replace.[^POS-51856]

[^POS-51856]: **POS-51856.** The MariaDB target must build on MySQL's, and not both on a common base. *Scope:* MySQL and MariaDB, because MariaDB then shares whatever it doesn't replace. *Explained in:* [Principles](../../principles.md#familiar-with-one-target-fluent-in-another-all-are-built-alike), [The planner and the runner](../migrations/planner-and-runner.md#you-can-add-support-for-another-database-without-changing-the-framework)

## MariaDB's target differs in statements, capabilities and how it reads schemas

**The adapter** writes some statements differently, or refuses others:

| Case | MySQL | MariaDB |
| --- | --- | --- |
| The values of the new row in an upsert | Are read with the name `new`, as in `` `new`.`role` `` | Are read with `` VALUES(`role`) ``[^POS-83199] |
| An update or delete whose filter or values read the table that it changes | Is refused. MySQL accepts it only in a form that copies and locks the whole table, so that writes at the same time can cause a *deadlock*[^POS-59318] | Is written |
| Related records as an ordered list in JSON | Is written | Is refused, because MariaDB lacks what this needs[^POS-44333] |

[^POS-83199]: **POS-83199.** In an upsert, MySQL's adapter must read the values of the new row with the name `new`, and MariaDB's with `VALUES()`. *Scope:* Every upsert on the two databases, because MariaDB doesn't accept a name there. *Explained in:* [Databases](../databases.md#another-database-needs-a-new-target-and-sometimes-a-new-family)
[^POS-59318]: **POS-59318.** MySQL's adapter must refuse an update or delete whose filter or values read the table that it changes. *Scope:* MySQL, which accepts it only in a form that copies and locks the whole table, so that writes at the same time can block each other for good. MariaDB's adapter writes it.
[^POS-44333]: **POS-44333.** MariaDB's adapter must refuse related records as an ordered list in JSON, because the database lacks what this needs. *Scope:* MariaDB. MySQL's adapter writes them.

**The list of capabilities** is shorter for MariaDB:

- MariaDB can't use a value of the outer query everywhere inside a subquery.[^POS-40477]
- If a list of records in JSON gets too long, MariaDB cuts it short, with only a warning.[^POS-79999] MySQL reports an error.

[^POS-40477]: **POS-40477.** MariaDB must not provide the capability `db.outerReferencesInDerivedTables`. *Scope:* MariaDB, because it can't use a value of the outer query everywhere inside a subquery. So the ORM client loads related records there with a query for each relation.
[^POS-79999]: **POS-79999.** MariaDB must not provide the capability `db.jsonAggWithoutTruncation`. *Scope:* MariaDB, because it cuts a list in JSON short that gets too long, with only a warning. So the ORM client loads related records there with a query for each relation.

Without these capabilities, the ORM client loads related records with a query for each relation, and not all in one.[^POS-40477][^POS-79999]

MariaDB also has `RETURNING` for `INSERT` and `DELETE`, but not for `UPDATE`. The key `db.returning` stands for all three, so it isn't on MariaDB's list.[^POS-83633] MySQL has no `RETURNING` at all.

[^POS-83633]: **POS-83633.** The key `db.returning` must stand for `RETURNING` on `INSERT`, `UPDATE` and `DELETE` together. *Scope:* Every SQL database. MariaDB has it only for `INSERT` and `DELETE`, so it doesn't provide the capability.

**The code that reads a schema from the database** turns MariaDB's answer into MySQL's form, so all code that works with the schema can be shared.[^POS-41472] MariaDB describes some columns and default values in other words, for example `int(11)` where MySQL says `int`. MySQL also has indexes on expressions, which MariaDB doesn't have.[^POS-654737]

[^POS-41472]: **POS-41472.** The code that reads a schema from MariaDB must bring the answer into MySQL's form, so that all code that works with the schema can be shared. *Scope:* MariaDB, for columns and default values that it describes in other words, such as `int(11)` for `int`.
[^POS-654737]: **POS-654737.** An application on MariaDB has to do without indexes on expressions, which MySQL has. *Scope:* MariaDB, also after a move from MySQL.

MariaDB's target also has an ID and a name of its own[^POS-749646], and tells the driver by which error number MariaDB reports a violated check constraint.

[^POS-749646]: **POS-749646.** A target that extends another one must have an ID of its own. *Scope:* Every target that uses the code of another one, because each contract and each migration names its target. It takes over whatever else it doesn't replace, and so also what its database doesn't have. *Explained in:* [Adding a database](adding-a-database.md#a-target-that-extends-another-replaces-only-what-differs)

MariaDB uses MySQL's types and codecs unchanged.[^POS-68312] Their IDs begin with `mysql/`, which names this set of types, and not the server.[^POS-68312]

[^POS-68312]: **POS-68312.** MariaDB must use MySQL's types and codecs unchanged, with their IDs that begin with `mysql/`. *Scope:* Every type on MariaDB. The beginning names this set of types, and not the server.

The same tests of the ORM client run against both databases.[^POS-15451] Where the results differ, the tests state what each database should do.[^POS-15451]

[^POS-15451]: **POS-15451.** The same tests of the ORM client must run against MySQL and MariaDB, and state what each database should do where the results differ. *Scope:* MySQL and MariaDB.

## Neither rolls back a schema change, and an upsert matches any unique key

**A change of the schema can't be undone by a transaction.** Both databases make each such statement permanent at once.[^ASM-229997] If a migration fails, the operations before that point stay.[^POS-19523] The application and each extension with tables of its own have separate migrations, a [contract space](../migrations/contract-spaces.md) each, and these are completed one after the other ([Running a migration](../migrations/running.md)).[^POS-19523]

[^ASM-229997]: **ASM-229997.** MySQL and MariaDB make each change of the schema permanent at once, and no transaction can undo it.
[^POS-19523]: **POS-19523.** A migration that fails on MySQL or MariaDB leaves the operations before that point in place, because both databases make each change of the schema permanent at once. *Scope:* MySQL and MariaDB. The contract spaces of the application and of each extension are completed one after the other.

**An upsert can't be limited to certain columns.** `ON DUPLICATE KEY UPDATE` updates the existing row if any unique key is taken.[^ASM-523353] So the ORM client allows `upsert` only if the contract shows that no unique key but the named one can be taken.[^POS-56711] This is right only if the contract lists every unique index of the table. If the database has one that the contract doesn't list, an upsert can change another row than the one that was meant, without an error. `db verify --strict` finds such an index.[^POS-646327]

[^ASM-523353]: **ASM-523353.** On MySQL and MariaDB, an upsert can't be limited to certain columns: `ON DUPLICATE KEY UPDATE` updates the row that exists if any unique key is taken.
[^POS-56711]: **POS-56711.** If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken. *Scope:* Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists. *Explained in:* [Databases](../databases.md#if-a-capability-isnt-listed-the-orm-client-takes-another-way-or-refuses), [The ORM client](../queries/orm-client.md#the-orm-client-refuses-undefined-filters-and-unfiltered-updates-and-deletes)
[^POS-646327]: **POS-646327.** On MySQL and MariaDB, the contract has to list every unique index of a table on which the application calls `upsert`. *Scope:* The ORM client. Prisma ORM doesn't notice at the call if the database has a unique index that the contract doesn't list: the upsert can then change another row than the one that was meant, without an error. `db verify --strict` finds such an index.

**Rows that collide can't be skipped safely.** There is `INSERT IGNORE`, but it also turns other errors into warnings, for example a violated foreign key. Therefore the adapter doesn't use it, and neither database has the capability for skipping.[^POS-65190]

[^POS-65190]: **POS-65190.** The adapter must not use `INSERT IGNORE` to skip rows that collide, and neither database may have the capability for skipping. *Scope:* MySQL and MariaDB, because it also turns other errors into warnings, such as a violated foreign key.

**Your own SQL must not change `sql_mode` or the character set, or it can open the way to SQL injection.**[^POS-39439] The library behind the driver writes each value into the statement as a quoted and escaped text, while other libraries send the values separately. MySQL and MariaDB have settings that change how such a text is read, above all these two. The driver sets them for each connection.[^POS-68536] If raw SQL, a stored procedure or a trigger changes them, a value can be read as SQL.[^POS-39439] The [README of the package](../../../../packages/3-targets/mysql/1-mysql/9-facade/README.md#environment-requirements) has the settings, and what else raw SQL must not contain.

[^POS-39439]: **POS-39439.** SQL that the user writes, stored procedures and triggers must not change the settings by which a quoted text is read. *Scope:* MySQL and MariaDB, because a value of a query could then be read as SQL. *Explained in:* [Databases](../databases.md#the-adapter-turns-each-plan-into-exactly-one-statement)
[^POS-68536]: **POS-68536.** The driver must set, for each connection, the settings that change how a quoted text is read. *Scope:* MySQL and MariaDB, because the library behind the driver writes the values into the statement, and a value could otherwise be read as SQL.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 325: MariaDB is its own target that extends the MySQL target](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)

<!-- recall:end -->
