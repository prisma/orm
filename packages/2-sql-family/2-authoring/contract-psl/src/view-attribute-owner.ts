import type {
  AuthoringAttributeSpecContributions,
  AuthoringContributions,
  AuthoringModelAttributeDescriptorNamespace,
} from '@internal/framework-components/authoring';
import { isAuthoringModelAttributeDescriptor } from '@internal/framework-components/authoring';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import type { AssembledAuthoringContributions } from '@internal/framework-components/control';
import { sqlAttributeSpecs } from './sql-attribute-specs';

type AuthoringComponent = Pick<ExtensionPackRef<string, string>, 'id' | 'authoring'>;

function claimsViewAttribute(namespace: AuthoringModelAttributeDescriptorNamespace): boolean {
  return Object.values(namespace).some((value) =>
    isAuthoringModelAttributeDescriptor(value)
      ? value.attribute === 'view'
      : claimsViewAttribute(value),
  );
}

/** Whether attribute specs have a `@@view` that isn't the SQL family's. An extension can register one there too; it has no effect on a contract. */
function hasOtherViewSpec(specs: AuthoringAttributeSpecContributions | undefined): boolean {
  return (
    specs !== undefined &&
    Object.hasOwn(specs.model, 'view') &&
    specs.model['view'] !== sqlAttributeSpecs.model.view
  );
}

/** Whether `@@view` in a schema is the SQL family's, which declares a database view. */
export function viewAttributeIsOurs(contributions: AuthoringContributions | undefined): boolean {
  return (
    !claimsViewAttribute(contributions?.modelAttributes ?? {}) &&
    !hasOtherViewSpec(contributions?.attributeSpecs)
  );
}

/** The component that has a `@@view` of its own, if one has. */
export function componentWithViewAttribute(
  components: readonly AuthoringComponent[],
): AuthoringComponent | undefined {
  return components.find(({ authoring }) => !viewAttributeIsOurs(authoring));
}

/** `specs` without our `@@view`. */
function withoutOurs(
  specs: AuthoringAttributeSpecContributions,
): AuthoringAttributeSpecContributions {
  const { view: _view, ...model } = specs.model;
  return { ...specs, model };
}

/** The family's attributes for a stack with these extensions: without our `@@view` where one of them has a `@@view` of its own, which was there first (ADR 342), and otherwise `specs` itself. */
export function sqlAttributeSpecsBeside(
  specs: AuthoringAttributeSpecContributions,
  extensions: readonly AuthoringComponent[],
): AuthoringAttributeSpecContributions {
  return componentWithViewAttribute(extensions) === undefined ? specs : withoutOurs(specs);
}

/** What a stack contributes, with the same choice made. A config composed without `defineConfig` has both attributes. */
export function lettingExtensionViewWin(
  contributions: AssembledAuthoringContributions,
): AssembledAuthoringContributions {
  return claimsViewAttribute(contributions.modelAttributes) &&
    !hasOtherViewSpec(contributions.attributeSpecs)
    ? { ...contributions, attributeSpecs: withoutOurs(contributions.attributeSpecs) }
    : contributions;
}
