export type PermissionAction =
  | "view"
  | "add"
  | "change"
  | "delete"
  | "publish"
  | "review"
  | "sign"
  | "manage"
  | "manage_lifetime"
  | "manage_groups"
  | "disable_2fa"
  | "gdpr_export"
  | "gdpr_erase"
  | "revoke";

export type PermissionKind = "action" | "scope";

export type StandardCrudAction = "view" | "add" | "change" | "delete" | "publish";

export type LegacyModelRef = `${string}.${string}`;

export interface PermissionEntry<
  Area extends string = string,
  Resource extends string = string,
  Action extends PermissionAction = PermissionAction,
  Kind extends PermissionKind = PermissionKind,
> {
  readonly key: `${Area}.${Resource}.${Action}`;
  readonly area: Area;
  readonly resource: Resource;
  readonly action: Action;
  readonly label: string;
  readonly description: string;
  readonly kind: Kind;
  readonly legacyCodenames: readonly string[];
}

export interface DefinePermissionInput<
  Area extends string,
  Resource extends string,
  Action extends PermissionAction,
  Kind extends PermissionKind = "action",
> {
  readonly area: Area;
  readonly resource: Resource;
  readonly action: Action;
  readonly label: string;
  readonly description: string;
  readonly kind?: Kind;
  readonly legacyCodenames?: readonly string[];
}

export interface StandardActionConfig {
  readonly label?: string;
  readonly description?: string;
  readonly kind?: PermissionKind;
  readonly legacyCodenames?: readonly string[];
}

export interface CustomActionConfig {
  readonly label: string;
  readonly description: string;
  readonly kind?: PermissionKind;
  readonly legacyCodenames?: readonly string[];
}

export type ActionSpecFor<A extends PermissionAction> = A extends StandardCrudAction
  ? StandardActionConfig | true
  : CustomActionConfig;

export type ResourceActionsMap = {
  readonly [A in PermissionAction]?: ActionSpecFor<A>;
};

export interface DefineResourceArrayInput<
  Area extends string,
  Resource extends string,
  Actions extends readonly StandardCrudAction[],
> {
  readonly area: Area;
  readonly resource: Resource;
  readonly plural?: string;
  readonly legacyModels?: readonly LegacyModelRef[];
  readonly actions: Actions;
}

export interface DefineResourceMapInput<
  Area extends string,
  Resource extends string,
  Actions extends ResourceActionsMap,
> {
  readonly area: Area;
  readonly resource: Resource;
  readonly plural?: string;
  readonly legacyModels?: readonly LegacyModelRef[];
  readonly actions: Actions;
}

type EntryKindForSpec<Spec> = Spec extends { readonly kind: infer K extends PermissionKind }
  ? K
  : "action";

type EntriesFromActionMap<
  Area extends string,
  Resource extends string,
  Actions extends ResourceActionsMap,
> = {
  [A in Extract<keyof Actions, PermissionAction>]: PermissionEntry<
    Area,
    Resource,
    A,
    EntryKindForSpec<Actions[A]>
  >;
}[Extract<keyof Actions, PermissionAction>];

const STANDARD_CRUD_ACTIONS: ReadonlySet<string> = new Set<StandardCrudAction>([
  "view",
  "add",
  "change",
  "delete",
  "publish",
]);

const DJANGO_CRUD_ACTIONS: ReadonlySet<string> = new Set(["view", "add", "change", "delete"]);

function isStandardCrudAction(action: PermissionAction): action is StandardCrudAction {
  return STANDARD_CRUD_ACTIONS.has(action);
}

function isActionList(
  actions: readonly StandardCrudAction[] | ResourceActionsMap,
): actions is readonly StandardCrudAction[] {
  return Array.isArray(actions);
}

function getDefaultLabel(action: StandardCrudAction, plural: string): string {
  switch (action) {
    case "view":
      return `View ${plural}`;
    case "add":
      return `Add ${plural}`;
    case "change":
      return `Edit ${plural}`;
    case "delete":
      return `Delete ${plural}`;
    case "publish":
      return `Publish ${plural}`;
  }
}

function getDefaultDescription(action: StandardCrudAction, plural: string): string {
  switch (action) {
    case "view":
      return `View ${plural} in the admin workbench.`;
    case "add":
      return `Create new ${plural}.`;
    case "change":
      return `Edit ${plural}.`;
    case "delete":
      return `Delete ${plural}.`;
    case "publish":
      return `Publish and unpublish ${plural}.`;
  }
}

function resolveDefaultLegacyCodenames(
  action: PermissionAction,
  legacyModels: readonly LegacyModelRef[] | undefined,
): readonly string[] {
  if (!legacyModels || legacyModels.length === 0 || !DJANGO_CRUD_ACTIONS.has(action)) {
    return [];
  }
  return legacyModels.map((modelRef) => {
    const dotIndex = modelRef.indexOf(".");
    if (dotIndex <= 0 || dotIndex === modelRef.length - 1) {
      throw new Error(`Invalid legacy model reference "${modelRef}"; expected "<app>.<model>".`);
    }
    const app = modelRef.slice(0, dotIndex);
    const model = modelRef.slice(dotIndex + 1);
    return `${app}.${action}_${model}`;
  });
}

/**
 * Defines a single permission entry with literal-preserving key and kind types.
 */
export function definePermission<
  const Area extends string,
  const Resource extends string,
  const Action extends PermissionAction,
  const Kind extends PermissionKind = "action",
>(
  input: DefinePermissionInput<Area, Resource, Action, Kind>,
): PermissionEntry<Area, Resource, Action, Kind> {
  return {
    key: `${input.area}.${input.resource}.${input.action}`,
    area: input.area,
    resource: input.resource,
    action: input.action,
    label: input.label,
    description: input.description,
    kind: (input.kind ?? "action") as Kind,
    legacyCodenames: input.legacyCodenames ?? [],
  };
}

/**
 * Defines a resource's permission entries using standard CRUD defaults with optional
 * per-action overrides, custom actions, scope kinds, and legacy Django codename mappings.
 */
export function defineResourcePermissions<
  const Area extends string,
  const Resource extends string,
  const Actions extends readonly StandardCrudAction[],
>(
  input: DefineResourceArrayInput<Area, Resource, Actions>,
): {
  readonly [I in keyof Actions]: Actions[I] extends StandardCrudAction
    ? PermissionEntry<Area, Resource, Actions[I], "action">
    : never;
};
export function defineResourcePermissions<
  const Area extends string,
  const Resource extends string,
  const Actions extends ResourceActionsMap,
>(
  input: DefineResourceMapInput<Area, Resource, Actions>,
): readonly EntriesFromActionMap<Area, Resource, Actions>[];
export function defineResourcePermissions(
  input:
    | DefineResourceArrayInput<string, string, readonly StandardCrudAction[]>
    | DefineResourceMapInput<string, string, ResourceActionsMap>,
): readonly PermissionEntry[] {
  const plural = input.plural ?? `${input.resource}s`;

  if (isActionList(input.actions)) {
    return input.actions.map((action) => ({
      key: `${input.area}.${input.resource}.${action}`,
      area: input.area,
      resource: input.resource,
      action,
      label: getDefaultLabel(action, plural),
      description: getDefaultDescription(action, plural),
      kind: "action",
      legacyCodenames: resolveDefaultLegacyCodenames(action, input.legacyModels),
    }));
  }

  const entries: PermissionEntry[] = [];
  for (const [rawAction, rawSpec] of Object.entries(input.actions)) {
    if (rawSpec === undefined) continue;
    const action = rawAction as PermissionAction;
    const spec: StandardActionConfig | CustomActionConfig = rawSpec === true ? {} : rawSpec;
    const label =
      spec.label ?? (isStandardCrudAction(action) ? getDefaultLabel(action, plural) : "");
    const description =
      spec.description ??
      (isStandardCrudAction(action) ? getDefaultDescription(action, plural) : "");

    if (!label || !description) {
      throw new Error(
        `Permission "${input.area}.${input.resource}.${action}" requires explicit label and description.`,
      );
    }

    const kind: PermissionKind = spec.kind ?? "action";
    const legacyCodenames =
      spec.legacyCodenames ?? resolveDefaultLegacyCodenames(action, input.legacyModels);

    entries.push({
      key: `${input.area}.${input.resource}.${action}`,
      area: input.area,
      resource: input.resource,
      action,
      label,
      description,
      kind,
      legacyCodenames,
    });
  }

  return entries;
}
