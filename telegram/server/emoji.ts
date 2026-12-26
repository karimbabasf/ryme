// The ids of Ryme's own emoji on Telegram. Made by the script that uploads them, so not edited by hand.
/** Ryme's own: the cubes and the status marks. The emoji after each id is what shows where a custom one cannot, as in a notification. */
export const marks = {
  "load": {
    "id": "4988006474467772322",
    "emoji": "🟡"
  },
  "calm": {
    "id": "4987836389467883970",
    "emoji": "🟡"
  },
  "done": {
    "id": "4988008785160178199",
    "emoji": "✅"
  },
  "complete": {
    "id": "4990303298423621971",
    "emoji": "✅"
  },
  "sent": {
    "id": "4990434299221117251",
    "emoji": "↗️"
  },
  "received": {
    "id": "4990338439846038168",
    "emoji": "↙️"
  },
  "swapped": {
    "id": "4992734060934597077",
    "emoji": "🔄"
  },
  "pending": {
    "id": "4992300174748420675",
    "emoji": "⏳"
  },
  "returned": {
    "id": "4990413447154894993",
    "emoji": "↩️"
  },
  "alert": {
    "id": "4990066332192999721",
    "emoji": "⚠️"
  },
  "backup": {
    "id": "5005752733873998393",
    "emoji": "🔑"
  }
} as const;

/** Each coin's own mark, by symbol. */
export const coinMarks: Readonly<Record<string, { readonly id: string; readonly emoji: string }>> = {
  "BTC": {
    "id": "4990470711953852827",
    "emoji": "🪙"
  },
  "ETH": {
    "id": "4990095082704079092",
    "emoji": "🪙"
  },
  "SOL": {
    "id": "4990467688296876471",
    "emoji": "🪙"
  },
  "NEAR": {
    "id": "4990295481583143202",
    "emoji": "🪙"
  },
  "USDC": {
    "id": "4990547072177409089",
    "emoji": "🪙"
  },
  "USDT": {
    "id": "4990013242102254341",
    "emoji": "🪙"
  },
  "XRP": {
    "id": "4992443768390027684",
    "emoji": "🪙"
  },
  "BNB": {
    "id": "4990140751091337708",
    "emoji": "🪙"
  },
  "DOGE": {
    "id": "4992517371244579587",
    "emoji": "🪙"
  },
  "TRX": {
    "id": "4992263401238432160",
    "emoji": "🪙"
  },
  "ADA": {
    "id": "4992510486412003757",
    "emoji": "🪙"
  },
  "ZEC": {
    "id": "4990047137984154207",
    "emoji": "🪙"
  },
  "LINK": {
    "id": "4990135141864048779",
    "emoji": "🪙"
  },
  "XLM": {
    "id": "4992323341802015046",
    "emoji": "🪙"
  },
  "BCH": {
    "id": "4990419610432965051",
    "emoji": "🪙"
  },
  "LTC": {
    "id": "4990285762072152827",
    "emoji": "🪙"
  },
  "SUI": {
    "id": "4992553307235944732",
    "emoji": "🪙"
  },
  "AVAX": {
    "id": "4990438598483381352",
    "emoji": "🪙"
  },
  "GRAM": {
    "id": "4992246238549117185",
    "emoji": "🪙"
  },
  "AAVE": {
    "id": "4992345611207445227",
    "emoji": "🪙"
  },
  "UNI": {
    "id": "4990104965423827284",
    "emoji": "🪙"
  },
  "ARB": {
    "id": "4990110909658564924",
    "emoji": "🪙"
  },
  "APT": {
    "id": "4992535130934348305",
    "emoji": "🪙"
  },
  "PEPE": {
    "id": "4990522599453756667",
    "emoji": "🪙"
  },
  "SHIB": {
    "id": "4990349439257282589",
    "emoji": "🪙"
  }
};
