/** As on iPhone (PasswordRule.swift). Only asked of a new one: a wallet that has a shorter one from before still opens with it, and nobody has to change it. */
export const leastLetters = 10;
export const isShort = (password: string): boolean => [...password.normalize("NFC")].length < leastLetters;

export type IsWeak = (password: string) => boolean;
/** The rule and its list of 10,000, 29 KB. Only a page where somebody picks a password needs them. */
export const passwordRule = (): Promise<IsWeak> => import("./password-rule").then(({ isWeak }) => isWeak);
