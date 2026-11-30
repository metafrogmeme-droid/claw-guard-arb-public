// Repository paths used by the CLIs.
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The one local secrets file (git-ignored). */
export const DEFAULT_ENV_FILE = fileURLToPath(new URL("../../.env", import.meta.url));
/** The committed template. */
export const ENV_EXAMPLE_FILE = fileURLToPath(new URL("../../.env.example", import.meta.url));
