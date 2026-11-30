// SPDX-License-Identifier: MIT
// Screenshots for the README and the demo script, from the same local anvil demo as the smokes.
// Runs only on request: SCREENSHOTS=1 npm --prefix web run e2e -- screenshots.spec.ts
// Shows throwaway local addresses only; no .env, no key.
import { expect, test, type Page } from "@playwright/test";
import { ANVIL_RPC, agentProposesBtc, deployment, roles } from "./chain";
import { testProviderScript } from "./testProvider";

test.skip(process.env.SCREENSHOTS !== "1", "screenshots run only with SCREENSHOTS=1");
test.use({ viewport: { width: 1100, height: 900 } });

const OUT = "../docs/screenshots";
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name });

async function open(page: Page, guard: "A" | "B"): Promise<void> {
  const { owner } = await roles(deployment(guard).guard);
  await page.addInitScript(testProviderScript(ANVIL_RPC, owner, "0x7a69"));
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Injected" }).click();
  await page.getByRole("button", { name: guard, exact: true }).click();
  await expect(page.getByText("Receipts written")).toBeVisible();
}

test("screenshots", async ({ page }) => {
  await open(page, "A");
  await page.screenshot({ path: `${OUT}/guard.png`, fullPage: true });

  await tab(page, "Receipts").click();
  await expect(page.getByTestId("tally")).toBeVisible();
  await page.screenshot({ path: `${OUT}/receipts.png`, fullPage: true });

  await tab(page, "Rules").click();
  await page.getByLabel(/Per-order cap/).fill("400");
  await page.getByLabel(/Max leverage/).fill("5");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByRole("button", { name: "Sign in your wallet" })).toBeVisible();
  await page.screenshot({ path: `${OUT}/rules-editor.png`, fullPage: true });

  const id = await agentProposesBtc(deployment("B").guard, 700_000n);
  await page.getByRole("button", { name: "B", exact: true }).click();
  await tab(page, "Pending").click();
  await expect(page.getByRole("article", { name: `Held order ${id}` })).toBeVisible();
  await page.screenshot({ path: `${OUT}/pending.png`, fullPage: true });
});
