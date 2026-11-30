// SPDX-License-Identifier: MIT
// Unit tests never touch the network: any real fetch fails the test.
import { vi } from "vitest";

vi.stubGlobal("fetch", (input: unknown) => {
  throw new Error(`network access is disabled in unit tests (fetch ${String(input)})`);
});
