import type { Phone } from "../telegram/phone";
import { initData } from "../telegram/webapp";
import type { WalletService } from "../wallet";
import { build } from "./build";
import { realClock } from "./clock";
import { realHttp } from "./http";
import { makeLocks } from "./locks";

export { type IsWeak, isShort, leastLetters, passwordRule } from "./passwords";
export { type WordList, wordList } from "./word-list";
export { type PaymentCode, readPaymentCode } from "./payment-code";

/** The wallet of this phone, over the real services. */
export const createWallet = (phone: Phone): WalletService =>
  build({ phone, http: realHttp, clock: realClock, locks: makeLocks(globalThis.navigator?.locks), who: initData }).service;
