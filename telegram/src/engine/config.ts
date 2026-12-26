import { feeAccount, server } from "../../../server/supabase/functions/_shared/ryme.json";

/** What only Ryme's owner can give, in the one file the server and the iPhone app read too. The app works fully without any of it. */
export const config = {
  /** Where the functions live, ".../functions/v1". With none nothing is ever sent, and the points page says that it isn't open yet. */
  server: server.startsWith("https://") ? `${server}/functions/v1` : null,
  /** The NEAR Intents account the fee goes to. */
  feeAccount: feeAccount || null,
};
