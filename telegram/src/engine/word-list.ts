/** The 2048 words of BIP39, in their order. Only `wordList` gives them out, and what reads or spells a phrase asks for them, so nothing does that before they are here. */
export type WordList = readonly string[];

/**
 * 5 KB that a start with a face never needs, so the app loads without them. They are a module of code and not a text: it comes whole or not at all, and
 * half a list would make other keys of the same phrase. Asked for as soon as the wallet opens its door (`Vault.state`), so nobody waits for them.
 */
export const wordList = (): Promise<WordList> => import("@scure/bip39/wordlists/english.js").then(({ wordlist }) => wordlist);
