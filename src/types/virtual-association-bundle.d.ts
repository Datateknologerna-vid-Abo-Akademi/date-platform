declare module "virtual:association-bundle" {
  import type { AssociationConfig } from "@associations/schema";

  export const bundledAssociationConfig: AssociationConfig | null;
  export const bundledAssociations: Record<string, AssociationConfig>;
}
