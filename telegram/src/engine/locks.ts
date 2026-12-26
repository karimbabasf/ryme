/** Two copies of the app can be open on one phone, over the same storage. One at a time through here. */
export interface Locks {
  run<T>(name: string, work: () => Promise<T>): Promise<T>;
}

/** Somebody else holds it and does not let go: a frozen copy of the app, most likely. */
export class Busy extends Error {
  constructor() {
    super("Busy");
    this.name = "Busy";
  }
}

/** Longer than any storage call may take, so a wait this long means the other copy is not working on it any more. */
const patience = 20_000;

/** The browser's own locks hold across every open copy. Without them one copy still takes turns with itself. */
export function makeLocks(manager: LockManager | undefined): Locks {
  const queues = new Map<string, Promise<unknown>>();
  return {
    run(name, work) {
      const turn = () => (manager ? shared(manager, name, work) : work());
      const next = (queues.get(name) ?? Promise.resolve()).then(turn, turn);
      queues.set(
        name,
        next.catch(() => undefined),
      );
      return next;
    },
  };
}

async function shared<T>(manager: LockManager, name: string, work: () => Promise<T>): Promise<T> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), patience);
  let began = false;
  try {
    return (await manager.request(name, { signal: giveUp.signal }, () => {
      began = true;
      clearTimeout(timer);
      return work();
    })) as T;
  } catch (error) {
    throw began ? error : new Busy();
  } finally {
    clearTimeout(timer);
  }
}
