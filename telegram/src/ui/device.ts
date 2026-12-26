import { telegram } from "../telegram/webapp";

/** Telegram for Mac. The other desktop app, "tdesktop", has no safe place for a key and never gets past the first page. */
export const isMac = (): boolean => telegram()?.platform === "macos";
