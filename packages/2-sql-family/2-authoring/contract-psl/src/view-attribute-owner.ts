import type { AuthoringModelAttributeDescriptorNamespace } from '@internal/framework-components/authoring';
import { isAuthoringModelAttributeDescriptor } from '@internal/framework-components/authoring';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import type { AssembledAuthoringContributions } from '@internal/framework-components/control';
import type { AttributeSpecNamespace } from '@internal/psl-parser';
import { contractError } from './contract-errors';
import { sqlAttributeSpecs } from './sql-attribute-specs';

type AuthoringComponent = Pick<ExtensionPackRef<string, string>, 'id' | 'authoring'>;

function claimsViewAttribute(namespace: AuthoringModelAttributeDescriptorNamespace): boolean {
  return Object.values(namespace).some((value) =>
    isAuthoringModelAttributeDescriptor(value)
      ? value.attribute === 'view'
      : claimsViewAttribute(value),
  );
}

/** The component that has a `@@view` of its own, if one has. */
export function componentWithViewAttribute(
  components: readonly AuthoringComponent[],
): AuthoringComponent | undefined {
  return components.find(({ authoring }) => claimsViewAttribute(authoring?.modelAttributes ?? {}));
}

/** The SQL family's attributes without `@@view`, for a stack where an extension has one of its own, which was there first (ADR 342). `undefined` where none has. */
export function sqlAttributeSpecsBeside(
  extensions: readonly AuthoringComponent[],
): AttributeSpecNamespace | undefined {
  if (componentWithViewAttribute(extensions) === undefined) return undefined;
  const { view: _view, ...model } = sqlAttributeSpecs.model;
  return { ...sqlAttributeSpecs, model };
}

/** Refuses a stack that has both the SQL family's `@@view` and an extension's, which only a config composed without `defineConfig` can have. */
export function assertOneViewAttribute(
  contributions: AssembledAuthoringContributions,
  components: readonly AuthoringComponent[],
  extensionIds: readonly string[],
): void {
  if (
    !Object.hasOwn(contributions.attributeSpecs.model, 'view') ||
    !claimsViewAttribute(contributions.modelAttributes)
  ) {
    return;
  }
  const owner = componentWithViewAttribute(components)?.id;
  const extension =
    owner === undefined
      ? `one of the extensions ${extensionIds.map((id) => `"${id}"`).join(', ')}`
      : `the extension "${owner}"`;
  throw contractError(
    'CONTRACT.PACK_CONTRIBUTION_INVALID',
    `The SQL family "sql" of @prisma/orm-family-sql and ${extension} both have a model attribute "@@view".`,
    {
      why: "This config was composed by hand, with the SQL family's own `@@view`. The extension's has to win, because Prisma added its own later.",
      fix: "Use defineConfig from the /config of your database package, such as @prisma/orm-postgres/config, or set `family: sqlFamilyFor(sql, extensions)`, with sqlFamilyFor from @prisma/orm-family-sql/family/control. A Prisma schema of this project then can't declare a database view; a TypeScript contract can.",
      meta: {
        attribute: 'view',
        family: 'sql',
        ...(owner === undefined ? {} : { extension: owner }),
      },
    },
  );
}
