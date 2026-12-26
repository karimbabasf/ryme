import { config } from "./config";

/** What Ryme takes from a swap, and only from a swap. 1Click keeps half of what it is asked for, so twice the share is asked. */
export interface Fee {
  /** The NEAR Intents account it is paid into. Public, and nobody on this phone holds its key. */
  readonly account: string;
  /** Ryme's own share, in hundredths of a percent. */
  readonly share: number;
}

/** Null until there is an account to pay it into, and then no swap asks for one. */
export const rymeFee: Fee | null = config.feeAccount === null ? null : { account: config.feeAccount, share: 25 };
export const asked = ({ share }: Fee): number => share * 2;

/** The name every quote goes by, so that deposits and sends can be counted without knowing whose they are. */
export const referral = "ryme";
