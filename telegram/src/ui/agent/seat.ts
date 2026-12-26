import type { AgentBrain, CandleSource } from "../../agent/contract";
import { noteNames, type Notes } from "../../agent/store";
import { Store } from "../store";
import type { ChatThread } from "./chat";
import type { AgentModel } from "./model";

export interface AgentParts {
  /** Null where nobody answers, because there is no server to ask through. */
  readonly brain: AgentBrain | null;
  readonly candles: CandleSource | null;
  /** Chats to start with, for the sample wallet. */
  readonly chats?: readonly ChatThread[];
}

/** What a log out takes of the agent's, by name: the chats and the yes, as the terms promise, and Intel's papers, which are nobody's secret but could be anybody's junk. */
export const forgotten = [noteNames.chats, noteNames.settings, noteNames.intel];

/** All of the agent that is in the first load. Its chats, its cards and whoever answers come with the tab. */
export class AgentSeat extends Store<{ showsChats: boolean }> {
  /** Fetches whoever answers. Set once, by whoever puts the app together. */
  source: () => Promise<AgentParts> = async () => ({ brain: null, candles: null });
  /** Where the agent keeps its notes on this phone, so a log out can take them by name without the agent's code. Set with `source`. */
  notes: Pick<Notes, "remove"> | null = null;
  /** From the first time that the tab or its page in Settings was opened. */
  model: AgentModel | null = null;

  constructor() {
    super({ showsChats: false });
  }

  /** Logging out takes the chats along, what it remembers, and the yes. Also when nobody has opened the tab since the start. */
  async forget(): Promise<void> {
    const { model } = this;
    this.model = null;
    this.set({ showsChats: false });
    // Also when its code can't be fetched right now, offline or after a deploy.
    const erased = Promise.all(forgotten.map((name) => this.notes?.remove(name))).catch(() => undefined);
    try {
      if (model) return await model.forget();
      const { brain } = await this.source();
      await brain?.forgetEverything();
    } finally {
      await erased;
    }
  }
}
