/** Text kept on this phone. The same shape as `Store` in src/telegram/phone.ts. A read that fails rejects: it never looks like "nothing there". */
export interface Notes {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
/** What the agent keeps there. The chats are sealed, the rest is nobody's secret. */
export const noteNames = { chats: "ryme.agent", settings: "ryme.agent.settings", near: "ryme.agent.near", intel: "ryme.agent.intel" };
