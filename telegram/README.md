# Ryme in Telegram

The Ryme wallet as a Telegram Mini App: the same seed phrase, rules, look and motion as the iPhone app, plus GRAM at the wallet's own TON address. The page is static, has no analytics, and the key stays on the device.

Two servers stand behind it, and neither sees a key. The bot's messages about money and its two reminders run beside the page (`server/` here). Points, the agent's relay, the book of moves and the lookups run on Ryme's own server (`../server`).

Live: [@rymewallet_bot](https://t.me/rymewallet_bot), on an iPhone or in Telegram for Mac.

## Run
Needs Node 24. In this folder:

```sh
npm ci
npm run dev
```

Open `http://localhost:5181/?sample=full&open`. That is a sample wallet with made-up money, password `plain sample`. More states are in `src/sample/wallet.ts`: try `sample=paused&open`.

## Test
```sh
npm run typecheck
npm test                  # about 4 minutes
npm run test:reviews      # the attacks of the second and third security review
npm run check:bundle      # size, contents, and the real CSP in two browsers
```

`npx playwright install chromium webkit` once before the first run. The agent's rules can also be broken on purpose, one at a time, and a test has to notice each: `python3 -I tools/mutate-agent.py`.

## Check what is live
```sh
npm run check:live
```

Builds the last release from its tag and compares every live file and header with it. GitHub does the same every hour (`.github/workflows/live.yml`). It can't see what the bot's functions hold, nor a page that is served to some people only.

## Ship
`node tools/deploy.mjs` builds the commit that is checked out, in a clean copy, puts it on Vercel, and compares every live file with that build. It takes only what is on GitHub's main. It reaches real people at once, and goes after the server when both change.

## Where things are
| Folder | What is in it |
|---|---|
| `src/ui` | The screens. They only know `WalletService` in `src/wallet.ts` |
| `src/engine` | Keys, vault, quotes, signing, balances, TON |
| `src/agent` | The agent: rules, tools, and the locked line to the model |
| `src/telegram` | The phone behind the app: secure storage, Face ID, scanner |
| `src/sample` | The sample wallet. It is not in a shipped build |
| `server` | The bot and its messages, and the list of paused networks |
| `review` | The proofs of the reviews, and two pretend Telegram clients the tests use |

`tools/i18n-lines.mjs` lists every sentence with the place it stands in, for translators, and `../docs/i18n/glossary.json` the words to use. No native speaker has read all of the 16 languages yet: a correction is welcome.
