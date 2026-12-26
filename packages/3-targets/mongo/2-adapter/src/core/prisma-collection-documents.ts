/** The document shapes of Prisma's own collections, declared once so the contract-free field accessor is typed without a contract. */

type StringField = { readonly codecId: 'mongo/string@1'; readonly nullable: false };
type DateField = { readonly codecId: 'mongo/date@1'; readonly nullable: false };
type ArrayField = { readonly codecId: 'mongo/array@1'; readonly nullable: false };

export type SignatureDocShape = {
  readonly _id: StringField;
  readonly storageHash: StringField;
  readonly profileHash: StringField;
  readonly invariants: ArrayField;
  readonly updatedAt: DateField;
  readonly unfinishedMigration: { readonly codecId: 'mongo/document@1'; readonly nullable: true };
};

export type ConfigDocShape = {
  readonly _id: { readonly codecId: 'mongo/int32@1'; readonly nullable: false };
  readonly policies: { readonly codecId: 'mongo/document@1'; readonly nullable: true };
};

export type LedgerDocShape = {
  readonly _id: { readonly codecId: 'mongo/objectId@1'; readonly nullable: false };
  readonly space: StringField;
  readonly from: StringField;
  readonly to: StringField;
  readonly migrationName: StringField;
  readonly migrationHash: StringField;
  readonly operations: ArrayField;
  readonly appliedAt: DateField;
};
