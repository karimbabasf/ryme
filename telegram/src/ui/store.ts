import { useRef, useSyncExternalStore } from "react";

/** State outside React, so a glide can change it in one synchronous step. */
export class Store<State extends object> {
  private listeners = new Set<() => void>();
  state: State;

  constructor(state: State) {
    this.state = state;
  }

  set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** `pick` must return something that stays the same while nothing changed: a field, not a new object. */
export function useStore<State extends object, Picked>(store: Store<State>, pick: (state: State) => Picked): Picked {
  const last = useRef<{ state: State; pick: typeof pick; picked: Picked }>(null);
  const read = () => {
    const now = last.current;
    if (now && now.state === store.state && now.pick === pick) return now.picked;
    const picked = pick(store.state);
    last.current = { state: store.state, pick, picked };
    return picked;
  };
  return useSyncExternalStore(store.subscribe, read);
}
