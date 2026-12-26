/** With the page taken away: no glide and no haptics. For `vi.mock`, which has to be called in the test's own file. */
export const still = async (load: () => Promise<object>) => ({ ...(await load()), glide: (change: () => void) => change(), settled: () => Promise.resolve(), reducedMotion: () => true });
export const quiet = async () => {
  const { Store } = await import("../../src/ui/store"), nothing = () => undefined;
  return { sight: new Store({ isAway: false, isCovered: false }), tap: nothing, pick: nothing, succeeded: nothing, warned: nothing, say: nothing };
};
