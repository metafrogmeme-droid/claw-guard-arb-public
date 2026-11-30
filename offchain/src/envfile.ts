// Read and edit a dotenv file, and write it atomically.
// Design ported from the NEAR Claw Guard repo (offchain/src/envfile.ts), rewritten for this project.
// The file holds throwaway test-network keys only. Errors name files and error codes, never content.
import { randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { CgError, ERR_ENV_FILE } from "./errors.js";

/** Parse dotenv text. */
export function parseEnvText(content: string): Record<string, string> {
  const parsed = parseEnv(content) as Record<string, string | undefined>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) if (v !== undefined) out[k] = v;
  return out;
}

/** Current non-empty value of `name`, or undefined. */
export function envValue(content: string, name: string): string | undefined {
  const value = parseEnvText(content)[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/**
 * Set each NAME=value, keeping every other line (and a trailing `# comment` on a replaced line).
 * Names not present are appended. Values may not contain whitespace, quotes, `#` or `\`.
 */
export function upsertEnv(content: string, updates: Readonly<Record<string, string>>): string {
  const lines = content === "" ? [] : content.replace(/\n$/, "").split("\n");
  for (const [name, value] of Object.entries(updates)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new CgError(ERR_ENV_FILE, `invalid variable name ${name}`);
    if (/[\s#"'\\]/.test(value)) throw new CgError(ERR_ENV_FILE, `the value for ${name} has a space, quote, # or backslash`);
    const pattern = new RegExp(`^(\\s*(?:export\\s+)?${name}\\s*=)[^#\\n]*?(\\s+#.*)?$`);
    const matches = lines.flatMap((line, i) => (pattern.test(line) ? [i] : []));
    if (matches.length === 0) {
      lines.push(`${name}=${value}`);
    } else {
      // Only the last assignment counts when the file is read; set every one so none can shadow it.
      for (const i of matches) {
        lines[i] = (lines[i] ?? "").replace(pattern, (_m, head: string, comment: string | undefined) => `${head}${value}${comment ?? ""}`);
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Prefix of every temp file, created next to the target (git-ignored by `.env.*`). */
export const ENV_TEMP_PREFIX = ".env.tmp-";

/** The file-system calls the atomic write uses. Tests swap one out to inject a failure. */
export interface EnvFileIo {
  openSync: (path: string, flags: string, mode?: number) => number;
  fchmodSync: (fd: number, mode: number) => void;
  writeFileSync: (fd: number, data: string) => void;
  fsyncSync: (fd: number) => void;
  ftruncateSync: (fd: number, length: number) => void;
  closeSync: (fd: number) => void;
  readFileSync: (path: string) => string;
  renameSync: (from: string, to: string) => void;
  unlinkSync: (path: string) => void;
}

export const defaultEnvFileIo: EnvFileIo = {
  openSync: (p, flags, mode) => openSync(p, flags, mode),
  fchmodSync: (fd, mode) => fchmodSync(fd, mode),
  writeFileSync: (fd, data) => writeFileSync(fd, data, "utf8"),
  fsyncSync: (fd) => fsyncSync(fd),
  ftruncateSync: (fd, length) => ftruncateSync(fd, length),
  closeSync: (fd) => closeSync(fd),
  readFileSync: (p) => readFileSync(p, "utf8"),
  renameSync: (from, to) => renameSync(from, to),
  unlinkSync: (p) => unlinkSync(p),
};

function errorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err ? String(err.code) : undefined;
}

/**
 * Refuse a target the atomic write must not replace: a symbolic link (never followed, even a
 * dangling one) or anything that is not a regular file. A missing file is fine.
 * Call it before a key exists, so a bad target is refused before there is anything to leak.
 */
export function assertEnvTarget(path: string): void {
  let stats;
  try {
    stats = lstatSync(path);
  } catch (err) {
    if (errorCode(err) === "ENOENT") return;
    throw new CgError(ERR_ENV_FILE, `cannot read ${path} (${errorCode(err) ?? "error"}). Nothing was written.`);
  }
  if (stats.isSymbolicLink()) {
    throw new CgError(ERR_ENV_FILE, `${path} is a symbolic link; cg-keys never writes through a link. Nothing was written.`);
  }
  if (!stats.isFile()) throw new CgError(ERR_ENV_FILE, `${path} is not a regular file. Nothing was written.`);
}

/**
 * Write `content` to `path` atomically, at file mode 0600 whatever the umask:
 * 1. create `.env.tmp-<random>` next to the target with O_CREAT|O_EXCL, fchmod 0600;
 * 2. write, fsync, read back (a mismatch fails);
 * 3. rename over the target, then fsync the folder (best effort).
 * On any error before the rename the temp file is removed (or emptied through its descriptor if it
 * cannot be removed) and the error is rethrown; the old file stays byte for byte as it was.
 */
export function writeEnvAtomic(path: string, content: string, io: EnvFileIo = defaultEnvFileIo): void {
  assertEnvTarget(path);
  const folder = dirname(path);
  const temp = join(folder, `${ENV_TEMP_PREFIX}${randomBytes(12).toString("hex")}`);
  let fd: number | undefined;
  try {
    fd = io.openSync(temp, "wx", 0o600);
    io.fchmodSync(fd, 0o600);
    io.writeFileSync(fd, content);
    io.fsyncSync(fd);
    if (io.readFileSync(temp) !== content) {
      throw new CgError(ERR_ENV_FILE, `the new ${basename(path)} did not read back as written. Nothing was changed.`);
    }
    io.renameSync(temp, path);
  } catch (err) {
    if (fd !== undefined) discardTemp(temp, fd, io);
    if (err instanceof CgError) throw err;
    throw new CgError(ERR_ENV_FILE, `could not write ${basename(path)} (${errorCode(err) ?? "error"}). Nothing was changed.`);
  } finally {
    if (fd !== undefined) {
      try {
        io.closeSync(fd);
      } catch {
        // already fsynced or already failing
      }
    }
  }
  fsyncFolder(folder, io);
}

/** Remove a temp file that may hold a key; if that fails, empty it through its open descriptor. */
function discardTemp(temp: string, fd: number, io: EnvFileIo): void {
  try {
    io.unlinkSync(temp);
    return;
  } catch (err) {
    if (errorCode(err) === "ENOENT") return;
  }
  try {
    io.ftruncateSync(fd, 0);
    io.fsyncSync(fd);
  } catch {
    // nothing more to do
  }
}

function fsyncFolder(folder: string, io: EnvFileIo): void {
  let fd: number | undefined;
  try {
    fd = io.openSync(folder, "r");
    io.fsyncSync(fd);
  } catch {
    // some platforms cannot fsync a folder; the rename is already done
  } finally {
    if (fd !== undefined) {
      try {
        io.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}
