// Decisions about names that the census cannot make. `build-name-audit.mjs` applies them before the tests of the slice contract.
// Each key is `<published path>#<name>`; each value gives a decision (`keep`, `remove` or `ea`) and the reason the table shows.

/** Names the five tests decide wrongly, each with the reason the table shows. */
export const nameOverrides = {
  '@prisma/orm-toolchain/cli/config-types#defineConfig': {
    decision: 'keep',
    reason:
      "kept with the re-export rule's exception: a hand-assembled config imports the generic `defineConfig` from here, which a facade's `defineConfig` does not replace, and shipped application guides told such configs to use this path",
  },
  '@prisma/orm-toolchain/cli/config-types#ContractConfig': {
    decision: 'keep',
    reason:
      "kept with the re-export rule's exception: the type of the `contract` entry a hand-assembled config passes to the generic `defineConfig` on this path",
  },
  '@prisma/orm-family-sql/builder/types#WhereFilter': {
    decision: 'keep',
    reason:
      "2, a type a user annotates their own code with (the method's rule): a reusable filter, a function that returns a `where` argument, names its return type with it, and no kept signature names it",
  },
  '@prisma/orm-framework/components/control#DATABASE_POLICIES_META_KEY': {
    decision: 'remove',
    mechanism: 'removed-later',
    reason:
      'removed by prisma/orm#31434, which deleted the contract signature fields no target uses; this table kept it',
  },
  // prisma/orm#31437 added these after this table's census: the toolchain's control client asks a family instance whether it stores contracts.
  '@prisma/orm-framework/components/control#hasContractStore': {
    decision: 'keep',
    reason:
      'added by prisma/orm#31437 after this table took its census; 3: the toolchain imports it',
  },
  '@prisma/orm-framework/components/control#ContractStoreCapable': {
    decision: 'keep',
    reason:
      "added by prisma/orm#31437 after this table took its census; 5: `hasContractStore`'s signature names it",
  },
  // prisma/orm#31427 made the late-binding namespace `unbound` everywhere: it renamed the contract's `UNBOUND_DOMAIN_NAMESPACE_ID` to `UNBOUND_NAMESPACE_ID` and removed the framework components' copies.
  '@prisma/orm-framework/contract/default-namespace#UNBOUND_NAMESPACE_ID': {
    decision: 'keep',
    reason: 'renamed by prisma/orm#31427 from `UNBOUND_DOMAIN_NAMESPACE_ID`, which this table kept',
  },
  '@prisma/orm-framework/contract/default-namespace#UNBOUND_DOMAIN_NAMESPACE_ID': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31427 to `UNBOUND_NAMESPACE_ID`',
  },
  '@prisma/orm-framework/contract/types#UNBOUND_DOMAIN_NAMESPACE_ID': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31427 to `UNBOUND_NAMESPACE_ID`',
  },
  '@prisma/orm-framework/components/ir#UNBOUND_NAMESPACE_ID': {
    decision: 'remove',
    mechanism: 'removed-later',
    reason:
      "removed by prisma/orm#31427, which made the contract's `UNBOUND_NAMESPACE_ID` the one name for the late-binding namespace; this table kept it",
  },
  '@prisma/orm-framework/components/psl-ast#UNBOUND_PSL_NAMESPACE_NAME': {
    decision: 'remove',
    mechanism: 'removed-later',
    reason:
      "removed by prisma/orm#31427, which made the namespace's name `unbound` everywhere; this table kept it",
  },
  // prisma/orm#31429 renamed these kept names after their slices took their census; the new name keeps the old one's decision.
  '@prisma/orm-framework/components/control#PRISMA_CONTRACT_SPACE_ID': {
    decision: 'keep',
    reason: 'renamed by prisma/orm#31429 from `PRISMA_SPACE_ID`, which this table kept',
  },
  '@prisma/orm-framework/components/control#PRISMA_SPACE_ID': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31429 to `PRISMA_CONTRACT_SPACE_ID`',
  },
  '@prisma/orm-framework/components/control#isPrismaContractSpace': {
    decision: 'keep',
    reason: 'renamed by prisma/orm#31429 from `isPrismaSpace`, which this table kept',
  },
  '@prisma/orm-framework/components/control#isPrismaSpace': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31429 to `isPrismaContractSpace`',
  },
  '@prisma/orm-framework/errors/control#errorPrismaContractSpaceBehind': {
    decision: 'keep',
    reason: 'renamed by prisma/orm#31429 from `errorPrismaSpaceBehind`, which this table kept',
  },
  '@prisma/orm-framework/errors/control#errorPrismaSpaceBehind': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31429 to `errorPrismaContractSpaceBehind`',
  },
  '@prisma/orm-family-sql/family/control#errorPrismaTablesAtEarlierContract': {
    decision: 'keep',
    reason:
      'renamed by prisma/orm#31429 from `errorPrismaTablesFromEarlierRelease`, which this table kept',
  },
  '@prisma/orm-family-sql/family/control#errorPrismaTablesFromEarlierRelease': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31429 to `errorPrismaTablesAtEarlierContract`',
  },
  '@prisma/orm-family-sql/family/control#unlessPrismaContractSpace': {
    decision: 'keep',
    reason: 'renamed by prisma/orm#31429 from `unlessPrismaSpace`, which this table kept',
  },
  '@prisma/orm-family-sql/family/control#unlessPrismaSpace': {
    decision: 'remove',
    mechanism: 'renamed',
    reason: 'renamed by prisma/orm#31429 to `unlessPrismaContractSpace`',
  },
  '@prisma/orm-family-sql/runtime#ContractSignatureReadResult': {
    decision: 'remove',
    mechanism: 'published-elsewhere',
    reason: 'kept declarations name it, and `relational-core/ast` publishes it',
  },

  '@prisma/orm-target-postgres/target/types#PostgresDatabaseSchemaNode': {
    decision: 'keep',
    reason:
      "3: Supabase's contract generator narrows the database it introspects to this node with `PostgresDatabaseSchemaNode.assert`; it is the PostgreSQL target's own model of a database, not a seam of Supabase, and an outside extension that ships a contract built from an existing database does the same",
  },
  // The PostgreSQL target keeps its types as sets (the data types with their parameter schemas, and the column helpers), though the census finds users for only some members.
  '@prisma/orm-target-postgres/target/data-types#pgBitLengthParams': {
    decision: 'keep',
    reason:
      "3, as a set with the data types: a codec for a parameterized PostgreSQL data type joins that type's parameter schema with its own keys, as the codec authoring guide says, so an extension that declares one needs the schema",
  },
  '@prisma/orm-target-postgres/target/data-types#pgCharacterLengthParams': {
    decision: 'keep',
    reason:
      "3, as a set with the data types: a codec for a parameterized PostgreSQL data type joins that type's parameter schema with its own keys, as the codec authoring guide says, so an extension that declares one needs the schema",
  },
  '@prisma/orm-target-postgres/target/data-types#pgEnumParams': {
    decision: 'keep',
    reason:
      "3, as a set with the data types: a codec for a parameterized PostgreSQL data type joins that type's parameter schema with its own keys, as the codec authoring guide says, so an extension that declares one needs the schema",
  },
  '@prisma/orm-target-postgres/target/data-types#pgNumericParams': {
    decision: 'keep',
    reason:
      "3, as a set with the data types: a codec for a parameterized PostgreSQL data type joins that type's parameter schema with its own keys, as the codec authoring guide says, so an extension that declares one needs the schema",
  },
  '@prisma/orm-target-postgres/target/data-types#pgPrecisionParams': {
    decision: 'keep',
    reason:
      "3, as a set with the data types: a codec for a parameterized PostgreSQL data type joins that type's parameter schema with its own keys, as the codec authoring guide says, so an extension that declares one needs the schema",
  },
  '@prisma/orm-target-postgres/target/codec-descriptor#postgresCodec': {
    decision: 'keep',
    reason:
      '2, an error message: the error a PostgreSQL stack raises for a descriptor that is not a PostgreSQL descriptor tells an extension author to adapt it with `postgresCodec()`, so the target promises it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#boolColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#byteaColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#dateStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#dateTemporalColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#float4Column': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#float8Column': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#int2Column': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#int8BigIntColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#jsonbColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#plainJsonColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestampInstantColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestampJsDateColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestampStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestampTemporalColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestamptzJsDateColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timestamptzStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#bitColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#charColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#intervalPartsColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#intervalStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#numericBigNumberColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#numericStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#rawColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timeStringColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timeTemporalColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#timetzColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#varbitColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/adapter/column-types#varcharColumn': {
    decision: 'keep',
    reason:
      '2, as a set: the PostgreSQL facade forwards this path to applications, which declare a column of each PostgreSQL type their schema uses with it, and the documentation and the examples use members of it',
  },
  '@prisma/orm-target-postgres/target/data-types#pgBytea': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgDate': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgEnum': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgInet': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgJson': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgOid': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTextArray': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTsquery': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgXml': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgBit': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgBool': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgChar': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgFloat4': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgFloat8': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgInterval': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgMoney': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTime': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTimestamp': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTimestamptz': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgTimetz': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgVarbit': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgVarchar': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },
  '@prisma/orm-target-postgres/target/data-types#pgUuid': {
    decision: 'keep',
    reason:
      '3, as a set: an extension that declares a cast from or to a PostgreSQL type names the type by its declaration, so the target publishes every data type it declares; extensions already import `pgInt4`, `pgText` and `pgJsonb`',
  },

  // Names only below-GA packages of ours use. Rule 3 keeps each one GA when an outside author of that kind of package would need it, and gives it the Early Access prefix when it exists only for a seam of the one package that uses it; none of these is such a seam.
  '@prisma/orm-framework/components/authoring#AuthoringAttributeSpecContributions': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): the shape in which any family contributes its model and field attribute specs',
  },
  '@prisma/orm-framework/components/authoring#DiscriminatorFieldRefusal': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): why a discriminator field was refused, which any family that reads `@@discriminator` reports',
  },
  '@prisma/orm-framework/components/authoring#DiscriminatorVariantRefusal': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): why a discriminator variant was refused, which any family that reads `@@base` reports',
  },
  '@prisma/orm-framework/components/authoring#EnumBlockSite': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): where an enum block was written, which any family needs to report a problem with one of its members',
  },
  '@prisma/orm-framework/components/authoring#EnumMemberProblem': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): the problems an enum member can have, which any family that stores enums reports',
  },
  '@prisma/orm-framework/components/authoring#enumMemberProblemDiagnostic': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): turns an enum member problem into the PSL diagnostic every family reports for it',
  },
  '@prisma/orm-framework/components/codec#DataTypeParamsProblem': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): a refused set of data type parameters, which any family that checks type parameters reports',
  },
  '@prisma/orm-framework/components/codec#isIntegerIn': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): checks a value against an integer range, which any target with bounded integer codecs needs',
  },
  '@prisma/orm-framework/components/codec#isoDateStringText': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB and SQLite targets): reads a date stored as ISO text, which any target that stores dates as text needs',
  },
  '@prisma/orm-framework/components/codec#requireValueOf': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): checks a written value has the data type a codec expects, which any family reading values needs',
  },
  '@prisma/orm-framework/components/control#FailedCheck': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): a precheck or postcheck that failed, which any target that runs migration checks reports',
  },
  '@prisma/orm-framework/components/control#ResolvedFieldBackfillStatement': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): a resolved backfill statement of a migration, which any target that backfills a field plans',
  },
  '@prisma/orm-framework/components/control#ResolvedFieldConvertStatement': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): a resolved convert statement of a migration, which any target that changes a field type plans',
  },
  '@prisma/orm-framework/components/psl-ast#namespacePslExtensionBlocks': {
    decision: 'keep',
    reason:
      "3, below-GA packages only (the Supabase extension): reads a namespace's extension blocks from the PSL syntax tree; our PSL printer uses it too, so it is a general helper for any tool that walks a schema, not a seam of Supabase",
  },
  '@prisma/orm-framework/components/psl-ast#PslNamedTypeDeclaration': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the Supabase extension): a node of the PSL syntax tree that `PslTypesBlock` holds; any tool that reads or writes a `types` block names it, so it is part of the tree, not a seam of Supabase',
  },
  '@prisma/orm-framework/components/runtime#RuntimeStatementStats': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): the statistics a runtime reports for a statement, which any family runtime fills in',
  },
  '@prisma/orm-framework/contract-authoring#enumMemberError': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): the error for an enum member a codec cannot store, which any family authoring enums raises',
  },
  '@prisma/orm-framework/contract/enum-accessor#EnumMemberCodecFor': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): the codec lookup the enum accessors take, which any family that builds enum accessors passes',
  },
  '@prisma/orm-framework/errors/execution#parseSignatureRowSafely': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB, MySQL and SQLite targets): reads the signature row a target stores in the database, which every target does',
  },
  '@prisma/orm-framework/psl-parser#int': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): an attribute argument type, one of the combinators any family or extension declares its attribute specs with',
  },
  '@prisma/orm-framework/psl-parser#json': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): an attribute argument type, one of the combinators any family or extension declares its attribute specs with',
  },
  '@prisma/orm-framework/psl-parser#num': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): an attribute argument type, one of the combinators any family or extension declares its attribute specs with',
  },
  '@prisma/orm-framework/psl-parser#UnsupportedAttribute': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): an attribute a family does not support, which any family reports',
  },
  '@prisma/orm-framework/psl-parser/interpret#consumeInvalidFkPairing': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB family): part of reading relations from PSL, which any family that interprets relations does',
  },
  '@prisma/orm-framework/ts-render#tsArraySource': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the SQLite target): writes an array as TypeScript source, which any target that generates code needs',
  },
  '@prisma/orm-framework/ts-render#tsQuotedTextSource': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the SQLite target): writes text as a quoted TypeScript string, which any target that generates code needs',
  },
  '@prisma/orm-framework/type-implementations/boolean#booleanFromInteger': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MySQL and SQLite targets): reads a boolean stored as an integer, which any target without a boolean column type needs',
  },
  '@prisma/orm-framework/type-implementations/boolean#integerFromBoolean': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MySQL and SQLite targets): stores a boolean as an integer, which any target without a boolean column type needs',
  },
  '@prisma/orm-framework/type-implementations/date#dateOfThisRealm': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): makes a date from another JavaScript realm usable, which any driver that hands back such dates needs',
  },
  '@prisma/orm-framework/type-implementations/date#hasDigitsBelow': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MySQL target): checks the precision of a written time, which any target with a fixed time precision needs',
  },
  '@prisma/orm-framework/type-implementations/date#withoutZerosBelowAMillisecond': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB and SQLite targets): normalises a time written below a millisecond, which any target that stores milliseconds needs',
  },
  '@prisma/orm-framework/type-implementations/date#withThreeFractionDigits': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB and SQLite targets): writes a time with millisecond precision, which any target that stores milliseconds needs',
  },
  '@prisma/orm-framework/type-implementations/decimal#decimalTextWithoutExponent': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): writes a decimal without an exponent, which any target that stores decimals as text needs',
  },
  '@prisma/orm-framework/type-implementations/decimal#decimalTextWithoutLeadingZeros': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB target): normalises decimal text, which any target that stores decimals as text needs',
  },
  '@prisma/orm-framework/type-implementations/duration#ISO_DURATION_AS_WRITTEN': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB, MySQL and SQLite targets): the syntax of an ISO duration, which any target that stores durations as text reads',
  },
  '@prisma/orm-framework/type-implementations/json#findNonJsonValue': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB and MySQL targets): finds the part of a value JSON cannot hold, which any target with a JSON codec reports',
  },
  '@prisma/orm-framework/type-implementations/now#INSTANT_STRING_NOW_GENERATOR_ID': {
    decision: 'keep',
    reason:
      '3, below-GA packages only (the MongoDB, MySQL and SQLite targets): the id of the generator for the current time as text, which any target that stores times as text uses',
  },
  // Decisions the census gets wrong for other reasons.
  '@prisma/orm-framework/components/psl-ast#PslDefaultValue': {
    decision: 'remove',
    mechanism: 'nothing',
    reason:
      "no test holds: its only user was psl-parser's entrypoint, which re-exported it and stops publishing it too",
  },
  '@prisma/orm-framework/components/psl-ast#PslDefaultFunctionValue': {
    decision: 'remove',
    mechanism: 'nothing',
    reason:
      "no test holds: its only user was psl-parser's entrypoint, which re-exported it and stops publishing it too",
  },
  '@prisma/orm-framework/components/psl-ast#PslDefaultLiteralValue': {
    decision: 'remove',
    mechanism: 'nothing',
    reason:
      "no test holds: its only user was psl-parser's entrypoint, which re-exported it and stops publishing it too",
  },
  '@prisma/orm-framework/ts-render#JsonValue': {
    decision: 'remove',
    reason:
      "no test holds: the declarations that name `JsonValue` import the one on `utils/json` or `contract/types`, and the census, which reads words, cannot tell them from ts-render's own",
  },
  '@prisma/orm-framework/ts-render#JsonObject': {
    decision: 'remove',
    reason:
      "no test holds: the declarations that name `JsonObject` import the one on `utils/json`, and the census, which reads words, cannot tell it from ts-render's own",
  },
};

/**
 * An `export *` of a whole path by another package's entrypoint, such as a facade's `contract-types` module re-exporting `@internal/contract/types`, does not by itself keep every name on the path.
 * It passes the names on, so a name an application, a generated file or a document imports through it counts for the name, as a facade's forwarded path does. Counting the re-export itself as a use would keep every name of the path whatever its users, which is what this slice exists to judge.
 */
export const wholesaleReexportKeeps = false;

/** The one unpublished subpath per workspace package that holds a package's names only its sibling workspace packages import, where the package uses that form rather than one subpath named for each module. */
export const siblingSubpaths = {
  '@prisma/orm-family-sql': 'family-wiring',
};

/** Names that go to a subpath named for their module rather than the package's fallback subpath: the module's name is free, or code an init entrypoint loads imports them, and the fallback module would load every module it re-exports. */
export const siblingSubpathOfName = {
  '@prisma/orm-framework/components/authoring#unknownTypeChoiceArgumentMessage':
    'type-choice-messages',
  '@prisma/orm-family-sql/relational-core/query-lane-context#ExecutionContext': 'execution-context',
  '@prisma/orm-toolchain/migration-tools/aggregate#loadContractSpaceAggregate': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#LoadAggregateInput': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#AggregateContractSpace': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#ContractAtOptions': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#ContractAtResult': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#ContractSpaceAggregate': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#DeclaredExtensionEntry': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#IntegrityQueryOptions': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/aggregate#IntegrityViolation': 'aggregate-loading',
  '@prisma/orm-toolchain/migration-tools/package#OnDiskMigrationPackage': 'migration-reading',
  '@prisma/orm-toolchain/migration-tools/refs#parseRefDocument': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#printRefDocument': 'ref-files',
  '@prisma/orm-toolchain/cli/control-api#ContractEmitResult': 'contract-emit',
  '@prisma/orm-toolchain/cli/control-api#disposeEmitQueue': 'contract-emit',
  '@prisma/orm-toolchain/cli/control-api#executeContractEmit': 'contract-emit',
  '@prisma/orm-toolchain/migration-tools/aggregate#ContractSignatureCheckResult':
    'aggregate-verification',
  '@prisma/orm-toolchain/migration-tools/aggregate#ContractSignatureRecordLike':
    'aggregate-verification',
  '@prisma/orm-toolchain/migration-tools/aggregate#PerSpacePlan': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#PlannerError': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#PlannerSuccess': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#ResolveRecordedPathOutcome':
    'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#VerifierOutput': 'aggregate-verification',
  '@prisma/orm-toolchain/migration-tools/aggregate#allStorageElementsExternal':
    'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#buildFabricatedMigrationEdge':
    'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#collectAggregateNamespaces':
    'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#contractHashAtSignature':
    'aggregate-verification',
  '@prisma/orm-toolchain/migration-tools/aggregate#planMigration': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#requireHeadRef': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#resolveRecordedPath': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#spacesInApplyOrder': 'aggregate-planning',
  '@prisma/orm-toolchain/migration-tools/aggregate#verifyMigration': 'aggregate-verification',
  '@prisma/orm-toolchain/migration-tools/hash#verifyMigrationHash': 'migration-reading',
  '@prisma/orm-toolchain/migration-tools/io#formatMigrationDirName': 'migration-reading',
  '@prisma/orm-toolchain/migration-tools/io#readMigrationPackage': 'migration-reading',
  '@prisma/orm-toolchain/migration-tools/io#readMigrationsDir': 'migration-reading',
  '@prisma/orm-toolchain/migration-tools/migration#buildMigrationArtifacts': 'migration-writing',
  '@prisma/orm-toolchain/migration-tools/migration-ts#formatMigrationTs': 'migration-writing',
  '@prisma/orm-toolchain/migration-tools/migration-ts#writeMigrationTs': 'migration-writing',
  '@prisma/orm-toolchain/migration-tools/refs#HEAD_REF_NAME': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#advanceRef': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#deleteRef': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#readRefs': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#refsByContractHash': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/refs#validateRefValue': 'ref-files',
  '@prisma/orm-toolchain/migration-tools/spaces#SpacePlanOutput': 'space-planning',
  '@prisma/orm-toolchain/migration-tools/spaces#classificationNeedsLedger': 'space-planning',
  '@prisma/orm-toolchain/migration-tools/spaces#classifyInstalledSpaceRow': 'space-planning',
  '@prisma/orm-toolchain/migration-tools/spaces#isValidSpaceId': 'space-directories',
  '@prisma/orm-toolchain/migration-tools/spaces#listContractSpaceDirectories': 'space-directories',
  '@prisma/orm-toolchain/migration-tools/spaces#planAllSpaces': 'space-planning',
  '@prisma/orm-toolchain/migration-tools/spaces#readContractSpaceHeadRef': 'space-directories',
  '@prisma/orm-family-sql/contract/required-capabilities#describeRefusedValue': 'refused-value',
  '@prisma/orm-target-postgres/target/codecs#assemblePostgresCodecRegistry': 'codec-registry',
  '@prisma/orm-target-postgres/target/codecs#createPostgresBuiltinCodecLookup': 'codec-registry',
  '@prisma/orm-target-postgres/target/codecs#createPostgresCodecRegistryWithBuiltins':
    'codec-registry',
  '@prisma/orm-target-postgres/target/codecs#parsePostgresListText': 'list-decoder',
  '@prisma/orm-target-postgres/target/control#parsePostgresListText': 'list-decoder',
  '@prisma/orm-target-postgres/target/rls-canonicalize#POLICY_COMMAND_SQL': 'rls-policy-sql',
  '@prisma/orm-target-postgres/target/rls-canonicalize#policyRoleList': 'rls-policy-sql',
  '@prisma/orm-target-postgres/target/sql-utils#CONTROL_PLANE_LC_MONETARY': 'sql-literals',
  '@prisma/orm-target-postgres/target/sql-utils#escapeLiteral': 'sql-literals',
  '@prisma/orm-target-postgres/target/sql-utils#inlineLiteral': 'sql-literals',
  '@prisma/orm-target-postgres/target/sql-utils#qualifyName': 'sql-identifiers',
  '@prisma/orm-target-postgres/target/sql-utils#quoteIdentifier': 'sql-identifiers',
  '@prisma/orm-target-postgres/target/codecs#postgresCodecRegistry': 'registry',
  '@prisma/orm-target-postgres/target/runtime#postgresNowGenerators': 'date-time-now-generators',
  '@prisma/orm-target-postgres/target/runtime#validatePostgresIsolationLevel':
    'transaction-isolation',
  '@prisma/orm-target-postgres/target/server-version#readPostgresServerVersionNumber':
    'server-version-number',
  '@prisma/orm-target-postgres/target/types#PostgresSchemaNodeKind': 'schema-node-kinds',
};
