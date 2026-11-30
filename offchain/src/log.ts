// Secrets and redaction. Every CLI writes through `log`, which removes any
// registered secret from the text before it reaches the console. Secrets are registered as soon as
// they exist (`new Secret(...)`), so a mistake elsewhere still cannot print one.
import { format, inspect } from "node:util";

export const REDACTED = "[REDACTED]";

/** Shorter values are not keys; redacting them would mangle normal output. */
const MIN_REDACT_LENGTH = 8;
const knownSecrets = new Set<string>();

/** Register a value so `redact()` removes it (and its form without a 0x prefix) from any text. */
export function registerSecret(value: string): void {
  if (value.length < MIN_REDACT_LENGTH) return;
  knownSecrets.add(value);
  if (/^0x[0-9a-fA-F]+$/.test(value)) knownSecrets.add(value.slice(2));
}

/**
 * Review H2: an RPC URL can carry a provider API key in its path (`/v2/<key>`), its query
 * (`?apikey=…`) or its user info, and viem keeps those in error messages. Register the whole URL and
 * every part that can hold a key, so `redact()` removes them from anything printed.
 */
export function registerUrlSecrets(url: string): void {
  registerSecret(url);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return; // not a URL: the whole value is registered above
  }
  // Review J3: a bad % sequence must never stop redaction; keep the raw form when decoding fails.
  const both = (raw: string) => {
    registerSecret(raw);
    try {
      registerSecret(decodeURIComponent(raw));
    } catch {
      // raw form registered above
    }
  };
  registerSecret(u.href);
  registerSecret(`${u.origin}${u.pathname}`);
  // Review J3: some providers put the key in the host name, and an error can name only the host.
  registerSecret(u.host);
  registerSecret(u.hostname);
  if (u.username !== "") both(u.username);
  if (u.password !== "") both(u.password);
  if (u.pathname !== "/") registerSecret(`${u.pathname}${u.search}`);
  registerSecret(u.pathname);
  for (const segment of u.pathname.split("/")) both(segment);
  if (u.search !== "") registerSecret(u.search);
  // Raw (still percent-encoded) and decoded query values, each on its own (review J3).
  for (const pair of u.search.replace(/^\?/, "").split("&")) {
    const eq = pair.indexOf("=");
    if (eq >= 0) both(pair.slice(eq + 1));
  }
  for (const value of u.searchParams.values()) registerSecret(value);
}

/**
 * Holds a secret value. String conversion, JSON and util.inspect all show a placeholder;
 * only `reveal()` returns the value.
 */
export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
    registerSecret(value);
  }
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return REDACTED;
  }
  toJSON(): string {
    return REDACTED;
  }
  [inspect.custom](): string {
    return REDACTED;
  }
}

/** Remove every registered secret from `text` (longest first, case-insensitive for hex). */
export function redact(text: string): string {
  let out = text;
  for (const secret of [...knownSecrets].sort((a, b) => b.length - a.length)) {
    const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), REDACTED);
  }
  return out;
}

/** Console logging that always goes through `redact()`. CLIs use this, never console.* directly. */
export const log = {
  info: (...args: unknown[]): void => {
    console.log(redact(format(...args)));
  },
  error: (...args: unknown[]): void => {
    console.error(redact(format(...args)));
  },
};
