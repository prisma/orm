---
type: Subject Page
title: "MySQL and MariaDB"
description: "How MariaDB's target reuses MySQL's, what differs between the two and in which part each difference stands, and what is the same for both. For example: MariaDB has a target of its own, and isn't an option of MySQL's. How the two differ from other databases in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
x-presents: [POS-83930]
x-belongs-to: /design/subjects/databases.md
---

# MySQL and MariaDB

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

MySQL and MariaDB each have a target, and both belong to the SQL family. MariaDB's target reuses MySQL's, and replaces only what differs.[^POS-64716] [Databases](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs) shows this with one statement. This page has the other differences, and says why the design is this way ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)).

[^POS-64716]: **POS-64716.** A target may use another target of its family, and then must not copy its code, but replace only what differs. *Applies to:* Every target, such as that of MariaDB, which uses MySQL's. A correction of the one then reaches the other. *Why:* [Databases: Databases with the same data model and query language belong to one family](../databases.md#databases-with-the-same-data-model-and-query-language-belong-to-one-family), [Databases: MariaDB's target reuses MySQL's and replaces only what differs](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs), [Databases: Somebody who adds a database writes a target, and at most a family](../databases.md#somebody-who-adds-a-database-writes-a-target-and-at-most-a-family)

## MariaDB's target replaces a few methods of the adapter, the list of capabilities, and how a schema is read

**The adapter** writes some statements differently, or refuses others:

| Case | MySQL | MariaDB |
| --- | --- | --- |
| The values of the new row in an upsert | Are read with the name `new`, as in `` `new`.`role` `` | Are read with `` VALUES(`role`) ``[^POS-83199] |
| An update or delete whose filter or values read the table that it changes | Is refused. MySQL accepts it only in a form that copies and locks the whole table, so that writes at the same time can block each other for good[^POS-59318] | Is written |
| Related records as an ordered list in JSON | Is written | Is refused, because MariaDB lacks what this needs[^POS-44333] |

[^POS-83199]: **POS-83199.** In an upsert, MySQL's adapter must read the values of the new row with the name `new`, and MariaDB's with `VALUES()`. *Applies to:* Every upsert on the two databases, because MariaDB doesn't accept a name there. *Why:* [Databases](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs)
[^POS-59318]: **POS-59318.** MySQL's adapter must refuse an update or delete whose filter or values read the table that it changes. *Applies to:* MySQL, which accepts it only in a form that copies and locks the whole table, so that writes at the same time can block each other for good. MariaDB's adapter writes it.
[^POS-44333]: **POS-44333.** MariaDB's adapter must refuse related records as an ordered list in JSON, because the database lacks what this needs. *Applies to:* MariaDB. MySQL's adapter writes them.

**The list of capabilities** is shorter for MariaDB:

- MariaDB can't use a value of the outer query everywhere inside a subquery.[^POS-40477]
- If a list of records in JSON gets too long, MariaDB cuts it short, with only a warning.[^POS-79999] MySQL reports an error.

[^POS-40477]: **POS-40477.** MariaDB must not provide the capability `db.outerReferencesInDerivedTables`. *Applies to:* MariaDB, because it can't use a value of the outer query everywhere inside a subquery. So the ORM client loads related records there with a query for each relation.
[^POS-79999]: **POS-79999.** MariaDB must not provide the capability `db.jsonAggWithoutTruncation`. *Applies to:* MariaDB, because it cuts a list in JSON short that gets too long, with only a warning. So the ORM client loads related records there with a query for each relation.

Without these capabilities, the ORM client loads related records with a query for each relation, and not all in one.[^POS-40477][^POS-79999]

MariaDB also has `RETURNING` for `INSERT` and `DELETE`, but not for `UPDATE`. The key `db.returning` stands for all three, so it isn't on MariaDB's list.[^POS-83633] MySQL has no `RETURNING` at all.

[^POS-83633]: **POS-83633.** The key `db.returning` must stand for `RETURNING` on `INSERT`, `UPDATE` and `DELETE` together. *Applies to:* Every SQL database. MariaDB has it only for `INSERT` and `DELETE`, so it doesn't provide the capability. *Why:* [Databases](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs)

**The code that reads a schema from the database** deals with the fact that MariaDB describes some columns and default values in other words, for example `int(11)` where MySQL says `int`. It turns MariaDB's answer into MySQL's form, so all code that works with the schema can be shared.[^POS-41472] MySQL also has indexes on expressions, which MariaDB doesn't have.

[^POS-41472]: **POS-41472.** The code that reads a schema from MariaDB must bring the answer into MySQL's form, so that all code that works with the schema can be shared. *Applies to:* MariaDB, for columns and default values that it describes in other words, such as `int(11)` for `int`.

MariaDB uses MySQL's types and codecs unchanged.[^POS-68312] Their IDs begin with `mysql/`, which names this set of types, and not the server.[^POS-68312]

[^POS-68312]: **POS-68312.** MariaDB must use MySQL's types and codecs unchanged, with their IDs that begin with `mysql/`. *Applies to:* Every type on MariaDB. The beginning names this set of types, and not the server.

The same tests of the ORM client run against both databases.[^POS-15451] Where the results differ, the tests state what each database should do.[^POS-15451]

[^POS-15451]: **POS-15451.** The same tests of the ORM client must run against MySQL and MariaDB, and state what each database should do where the results differ. *Applies to:* MySQL and MariaDB.

## MariaDB has its own target, so that a contract says which of the two databases it is for

The contract names its target.[^POS-36459] If MariaDB were an option of MySQL's target, the contract for a MariaDB database would say `mysql`, and nothing could notice that it is used with the wrong server.[^POS-83930] Nor could the client find out in time by asking the server: it chooses how to query from the contract, before it connects.

[^POS-36459]: **POS-36459.** The contract must name its target. *Applies to:* Every contract. MySQL and MariaDB are two targets. *Why:* [Databases: An application names its database in two files, and a mismatch is refused](../databases.md#an-application-names-its-database-in-two-files-and-a-mismatch-is-refused), [Databases: MariaDB's target reuses MySQL's and replaces only what differs](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs)
[^POS-83930]: **POS-83930.** MariaDB must have a target of its own, and not be an option of MySQL's. *Applies to:* Every project on MariaDB, so that the contract says for which of the two databases it was made. *Why:* [Databases](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs)

So the client for each of the two refuses a contract that was made for the other.[^POS-93258] A project that moves from MySQL to MariaDB emits its contract again.[^POS-73362]

[^POS-93258]: **POS-93258.** A client and every command must refuse a contract that names another target than their own. *Applies to:* Every client, and every command for the contract of the application and those of its extensions. This says nothing about the snapshots of contracts in migrations. *Why:* [The contents of contract.json](../data-contract/contract-json.md#contractjson-leaves-out-entries-that-say-nothing-new-so-equal-contracts-have-equal-hashes), [Databases: An application names its database in two files, and a mismatch is refused](../databases.md#an-application-names-its-database-in-two-files-and-a-mismatch-is-refused), [Databases: MariaDB's target reuses MySQL's and replaces only what differs](../databases.md#mariadbs-target-reuses-mysqls-and-replaces-only-what-differs)
[^POS-73362]: **POS-73362.** A project that moves from MySQL to MariaDB has to emit its contract again. *Applies to:* Projects that change between the two, because the contract names its target.

Two other ways were considered:

- **To copy MySQL's code.** The copies would drift apart, and each correction would have to be made twice.
- **To build both on a common base.** This base would be MySQL with a few methods missing. For each later change to MySQL, somebody would first have to decide whether it belongs there. As it is, MariaDB shares whatever it doesn't replace.[^POS-51856]

[^POS-51856]: **POS-51856.** MariaDB's target must build on MySQL's, and not both on a common base. *Applies to:* MySQL and MariaDB, because MariaDB then shares whatever it doesn't replace.

## On both, a failed migration isn't undone, and an upsert reacts to every unique key

**A change of the schema can't be undone by a transaction.** Both databases make each such statement permanent at once. If a migration fails, the operations before that point stay.[^POS-19523] The application and each extension with tables of its own have separate migrations, a [contract space](../migrations/contract-spaces.md) each, and these are completed one after the other ([Running a migration](../migrations/running.md)).[^POS-19523]

[^POS-19523]: **POS-19523.** A migration that fails on MySQL or MariaDB leaves the operations before that point in place, because both databases make each change of the schema permanent at once. *Applies to:* MySQL and MariaDB. The contract spaces of the application and of each extension are completed one after the other.

**An upsert can't be limited to certain columns.** `ON DUPLICATE KEY UPDATE` updates the existing row if any unique key is taken. So the ORM client allows `upsert` only if the contract shows that no unique key but the named one can be taken.[^POS-56711] This is right only if the contract lists every unique index of the table. If the database has one that the contract doesn't list, an upsert can change another row than the one that was meant, without an error. `db verify --strict` finds such an index.

[^POS-56711]: **POS-56711.** If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken. *Applies to:* Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists. *Why:* [Databases](../databases.md#the-orm-client-plans-a-query-with-the-features-in-the-contract-and-no-others)

**Rows that collide can't be skipped safely.** There is `INSERT IGNORE`, but it also turns other errors into warnings, for example a violated foreign key. Therefore the adapter doesn't use it, and neither database has the capability for skipping.[^POS-65190]

[^POS-65190]: **POS-65190.** The adapter must not use `INSERT IGNORE` to skip rows that collide, and neither database may have the capability for skipping. *Applies to:* MySQL and MariaDB, because it also turns other errors into warnings, such as a violated foreign key.

**The library behind the driver writes the values into the statement.** Other libraries send them separately. Here, each value stands in the statement as a quoted text with special characters marked, and MySQL and MariaDB have settings that change how such a text is read. So the driver sets these for each connection.[^POS-68536] SQL that the user writes, stored procedures and triggers must not change them, because a value could then be read as SQL.[^POS-39439] The [README of the package](../../../../packages/3-targets/mysql/1-mysql/9-facade/README.md#environment-requirements) has the settings, and what else raw SQL must not contain.

[^POS-68536]: **POS-68536.** The driver must set, for each connection, the settings that change how a quoted text is read. *Applies to:* MySQL and MariaDB, because the library behind the driver writes the values into the statement, and a value could otherwise be read as SQL.
[^POS-39439]: **POS-39439.** SQL that the user writes, stored procedures and triggers must not change the settings by which a quoted text is read. *Applies to:* MySQL and MariaDB, because a value of a query could then be read as SQL.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 325: MariaDB is its own target that extends the MySQL target](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)

<!-- recall:end -->
