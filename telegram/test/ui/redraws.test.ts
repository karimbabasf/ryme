import { describe, expect, it, vi } from "vitest";
import { walletIn } from "./agent-support";

vi.mock("../../src/ui/glide", async (load) => (await import("./agent-still")).still(load));
vi.mock("../../src/ui/shell", async () => (await import("./agent-still")).quiet());

/** What a new price may draw again. The twin of d4d80a1 on iPhone. */
describe("a price under another tab", () => {
  it("leaves Home as it was, and Home catches up when it is in front again", async () => {
    const { service, wallet } = await walletIn();
    expect(wallet.state.home).toBe(wallet.state.snapshot);
    const before = wallet.state.home;
    wallet.turn("agent");
    wallet.set({ snapshot: await service.snapshot() });
    expect(wallet.state.snapshot).not.toBe(before);
    expect(wallet.state.home).toBe(before);
    wallet.turn("wallet");
    expect(wallet.state.home).toBe(wallet.state.snapshot);
  });

  it("is no change to the activity when the moves read again are the same", async () => {
    const { wallet } = await walletIn();
    await wallet.refresh();
    const history = wallet.state.history;
    expect(history).not.toBeNull();
    await wallet.refresh();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(wallet.state.history).toBe(history);
  });
});
