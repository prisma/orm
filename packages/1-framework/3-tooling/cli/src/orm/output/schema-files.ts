/** The file a command's result schema is written to: its path with spaces as hyphens, such as `db-verify-output.schema.json`. */
export function outputSchemaFile(commandPath: string): string {
  return `${commandPath.replaceAll(' ', '-')}-output.schema.json`;
}

/** The import path `@prisma/orm-toolchain` publishes a command's result schema under, which the command declares as its `outputSchema`. */
export function outputSchemaSpecifier(commandPath: string): string {
  return `@prisma/orm-toolchain/cli/${outputSchemaFile(commandPath)}`;
}
