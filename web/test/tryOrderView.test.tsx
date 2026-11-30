// SPDX-License-Identifier: MIT
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DryRunResult, ParsedTry } from "../src/core/dryRun";
import { TryOrderView } from "../src/ui/TryOrderView";

afterEach(cleanup);

const ENGINE = "0xA141390aB4B7bC16ae3ba2084Ffa2B8512364D29" as const;
const allowed: DryRunResult = { verdict: "Allowed: within your limits", outcome: 0, reason: 0, notional: 250_000_000n, engine: ENGINE, blockNumber: 4242n };

function fill(size: string, price: string) {
  fireEvent.change(screen.getByLabelText(/^Size/), { target: { value: size } });
  fireEvent.change(screen.getByLabelText(/^Limit price/), { target: { value: price } });
}
const tryButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Try it" });

describe("TryOrderView", () => {
  it("starts disabled with the first problem in plain words, and never runs on a bad order", () => {
    const run = vi.fn(() => Promise.resolve(allowed));
    render(<TryOrderView run={run} />);
    expect(screen.getByText("Enter the size.")).toBeTruthy();
    expect(tryButton().disabled).toBe(true);
    fill("0", "50000");
    expect(screen.getByText("The size must be more than 0.")).toBeTruthy();
    fireEvent.submit(tryButton().closest("form") as HTMLFormElement);
    expect(run).not.toHaveBeenCalled();
  });

  it("shows the order value, then the guard's answer, the engine and the block; says nothing was sent", async () => {
    const run = vi.fn<(t: ParsedTry) => Promise<DryRunResult>>(() => Promise.resolve(allowed));
    render(<TryOrderView run={run} />);
    fill("0.005", "50000");
    expect(screen.getByText("Order value: 250 quote units.")).toBeTruthy();
    fireEvent.click(tryButton());
    const answer = await screen.findByRole("status", { name: "Dry run answer" });
    expect(answer.textContent).toContain("Allowed: within your limits");
    expect(answer.textContent).toContain("buy 0.005 BTC");
    expect(answer.textContent).toContain(ENGINE);
    expect(answer.textContent).toContain("block 4242");
    expect(answer.textContent).toContain("nothing was signed or sent");
    expect(run.mock.calls[0]?.[0].order).toMatchObject({ size: 500_000n, limitPrice: 50_000_000_000n, leverage: 1, isBuy: true, ownerOkRequested: false });
  });

  it("clears an old answer as soon as the order changes", async () => {
    render(<TryOrderView run={() => Promise.resolve(allowed)} />);
    fill("0.005", "50000");
    fireEvent.click(tryButton());
    await screen.findByRole("status", { name: "Dry run answer" });
    fireEvent.change(screen.getByLabelText(/^Leverage/), { target: { value: "50" } });
    expect(screen.queryByRole("status", { name: "Dry run answer" })).toBeNull();
  });

  it("passes side and the agent's own request for your OK through", async () => {
    const run = vi.fn<(t: ParsedTry) => Promise<DryRunResult>>(() => Promise.resolve(allowed));
    render(<TryOrderView run={run} />);
    fill("0.005", "50000");
    fireEvent.change(screen.getByLabelText(/^Side/), { target: { value: "sell" } });
    fireEvent.click(screen.getByLabelText(/asks for your OK/));
    fireEvent.click(tryButton());
    await screen.findByRole("status", { name: "Dry run answer" });
    expect(run.mock.calls[0]?.[0].order).toMatchObject({ isBuy: false, ownerOkRequested: true });
  });

  it("shows a failed dry run as an error, not a verdict", async () => {
    render(<TryOrderView run={() => Promise.reject(new Error("The guard's engine did not answer this order."))} />);
    fill("0.005", "50000");
    fireEvent.click(tryButton());
    expect((await screen.findByRole("alert")).textContent).toBe("The guard's engine did not answer this order. Nothing was sent.");
  });
});
