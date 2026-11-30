// Atomic .env write: mode 600, all-or-nothing on any failure, no temp file
// left behind, symlinks refused; dotenv edits keep the rest of the file. Values here are made at
// run time or are obviously not keys.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENV_TEMP_PREFIX, type EnvFileIo, defaultEnvFileIo, envValue, upsertEnv, writeEnvAtomic } from "../src/envfile.js";

let dir: string;
let target: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cg-envfile-"));
  target = join(dir, ".env");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const temps = () => readdirSync(dir).filter((f) => f.startsWith(ENV_TEMP_PREFIX));
const failing = (step: keyof EnvFileIo): EnvFileIo => ({
  ...defaultEnvFileIo,
  [step]: () => {
    throw Object.assign(new Error(`injected ${step} failure`), { code: "EIO" });
  },
});

describe("writeEnvAtomic", () => {
  it("writes the content at mode 600 and leaves no temp file", () => {
    writeEnvAtomic(target, "A=1\n");
    expect(readFileSync(target, "utf8")).toBe("A=1\n");
    expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(temps()).toEqual([]);
  });

  it.each(["writeFileSync", "fsyncSync", "renameSync", "fchmodSync"] as const)(
    "keeps the old file byte for byte and removes the temp file when %s fails",
    (step) => {
      const old = `OLD=${randomBytes(8).toString("hex")}\n`;
      writeFileSync(target, old);
      expect(() => writeEnvAtomic(target, "NEW=1\n", failing(step))).toThrow(/^ERR_ENV_FILE: /);
      expect(readFileSync(target, "utf8")).toBe(old);
      expect(temps()).toEqual([]);
    },
  );

  it("fails closed when the temp file does not read back as written", () => {
    writeFileSync(target, "OLD=1\n");
    const io: EnvFileIo = { ...defaultEnvFileIo, readFileSync: () => "something else" };
    expect(() => writeEnvAtomic(target, "NEW=1\n", io)).toThrow(/did not read back/);
    expect(readFileSync(target, "utf8")).toBe("OLD=1\n");
    expect(temps()).toEqual([]);
  });

  it("empties the temp file through its descriptor when it cannot be removed", () => {
    const io: EnvFileIo = {
      ...defaultEnvFileIo,
      renameSync: () => {
        throw new Error("injected rename failure");
      },
      unlinkSync: () => {
        throw Object.assign(new Error("injected unlink failure"), { code: "EACCES" });
      },
    };
    expect(() => writeEnvAtomic(target, "SECRET_LIKE=value\n", io)).toThrow(/^ERR_ENV_FILE: /);
    const left = temps();
    expect(left).toHaveLength(1);
    expect(readFileSync(join(dir, left[0] ?? ""), "utf8")).toBe("");
  });

  it("refuses a symlink target (even a dangling one)", () => {
    symlinkSync(join(dir, "nowhere"), target);
    expect(() => writeEnvAtomic(target, "A=1\n")).toThrow(/symbolic link/);
    expect(temps()).toEqual([]);
  });

  it("does not put file content in error messages", () => {
    const marker = randomBytes(16).toString("hex");
    try {
      writeEnvAtomic(target, `X=${marker}\n`, failing("renameSync"));
      expect.unreachable();
    } catch (err) {
      expect(String(err)).not.toContain(marker);
    }
  });
});

describe("upsertEnv / envValue", () => {
  it("replaces in place, keeps comments, appends new names", () => {
    const next = upsertEnv("# c\nA=1 # keep\nB=2\n", { A: "9", C: "3" });
    expect(next).toBe("# c\nA=9 # keep\nB=2\nC=3\n");
  });

  it("sets every duplicate assignment so a later line cannot shadow the new value", () => {
    const next = upsertEnv("A=1\nA=\n", { A: "7" });
    expect(envValue(next, "A")).toBe("7");
    expect(next).toBe("A=7\nA=7\n");
  });

  it("rejects bad names and values", () => {
    expect(() => upsertEnv("", { lower: "1" })).toThrow(/invalid variable name/);
    expect(() => upsertEnv("", { A: "has space" })).toThrow(/space/);
  });

  it("treats empty values as unset", () => {
    expect(envValue("A=\nB=  \n", "A")).toBeUndefined();
    expect(envValue("A=\nB=  \n", "B")).toBeUndefined();
  });
});
