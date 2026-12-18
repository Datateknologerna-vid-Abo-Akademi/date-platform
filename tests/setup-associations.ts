import { registerAssociationConfigs } from "@associations/index";
import { TEST_ASSOCIATIONS } from "./fixtures/associations";

registerAssociationConfigs(Object.values(TEST_ASSOCIATIONS));
