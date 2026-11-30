// Shared CLI plumbing: entry-point detection and redacted error output.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CgError } from "../errors.js";
import { log, redact } from "../log.js";

/** True when the module at `moduleUrl` is the script node/tsx was started with. */
export function isMain(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(entry);
  } catch {
    return false;
  }
}

/** Redacted one-line error text. Coded errors keep their `ERR_…:` prefix. */
export function errorText(err: unknown): string {
  if (err instanceof CgError) return redact(err.message);
  return redact(`Error: ${err instanceof Error ? err.message : String(err)}`);
}

/** Run a CLI main(); its return value is the exit code. Any error prints redacted and exits 1. */
export async function runCli(main: () => number | Promise<number>): Promise<void> {
  try {
    process.exitCode = await main();
  } catch (err) {
    log.error(errorText(err));
    process.exitCode = 1;
  }
}
