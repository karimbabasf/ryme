const key = "ryme-guide";

/**
 * Whether the guide still has to come by itself. It is owed from the moment a wallet is made on this phone or brought to it until it was seen to its end
 * or skipped, so one that was cut short comes again. Private mode keeps nothing, and then it is only owed until Ryme is closed.
 */
export function isDue(): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function setDue(isOwed: boolean): void {
  try {
    if (isOwed) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // See above.
  }
}
