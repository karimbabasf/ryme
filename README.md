<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/readme/header-still.png">
  <img src="brand/readme/header.gif" width="828" alt="Ryme. Execution on NEAR, inference on Arcium next.">
</picture>

# Ryme

A simple crypto wallet. One screen, one seed phrase, and the key stays on your phone.

Open it in Telegram: [@rymewallet_bot](https://t.me/rymewallet_bot), on an iPhone or in Telegram for Mac. The iPhone app is in private testing. More at [rymewallet.com](https://rymewallet.com).

- **One balance.** 25 coins over 21 networks. You pick a coin, not a chain.
- **Swaps that say everything first.** What you get at least and every fee in dollars, before Face ID.
- **Plain words when something is wrong.** If a network is paused, Ryme names it, says where your money is, and carries on by itself when it is back.
- **An agent that can't touch your money.** It reads prices, charts and chains, and fills in a card. Only your face or password approves it.
- **17 languages**, and amounts read the way you write them: `1,5` and `1.5` are the same number, and a pasted one that could mean two things in your language is asked about.

## What runs it

| | Today | Next |
|---|---|---|
| **Execution** | [NEAR Intents](https://near-intents.org). The phone signs one transfer, and the swap settles on NEAR, usually in under a minute. | |
| **Inference** | [NEAR AI Cloud](https://cloud.near.ai), a model in sealed hardware. The phone checks the hardware's proof and locks the question before it leaves. | [Arcium](https://arcium.com) |

```mermaid
flowchart LR
  A[You type an amount] --> B[Signed quote<br/>from NEAR Intents]
  B --> C{Phone checks<br/>signature, receiver,<br/>amount, minimum, fee}
  C -- anything off --> X[Stops, says why]
  C -- all right --> D[Face ID]
  D --> E[Phone signs<br/>one transfer]
  E --> F[Settles on NEAR]
```

## Is it as safe as a hardware wallet?

In five ways it makes the same promise, and a test holds it to each. In two ways no phone wallet can, and you should know which.

| A hardware wallet promises | Ryme | Held by |
|---|---|---|
| The key never leaves the device | Yes. It is made on the phone, and no server ever has it | `VaultTests`, `vault.test.ts` |
| You sign what you see | Yes. Every field that moves money is checked against the signed quote and read back before signing | `QuoteTests`, `quote.test.ts`, `amounts.json` |
| Nothing moves without your yes | Yes. One face or password for each move, and going away calls it off | `ApprovalTests`, `approval.test.ts` |
| The maker can't move your money | Yes. Our servers hold no key. They count points, keep your list of moves sealed, pass on locked questions and write the bot's messages | `server/tests/live` |
| Nothing is paid twice | Yes. A lost answer holds the coin back until the chain has said what happened | `SpendTests`, `once` in `approval.test.ts` |
| The key is never online | **No.** A phone is online. Malware that takes over iOS itself can reach what the wallet can | |
| The code can't change under you | **Partly.** The iPhone app is a signed build. The Telegram page comes from a web host, so whoever took over that account could change it. Every hour a check compares the live files with this code | `tools/live.mjs` |

So: spend from Ryme, and keep savings you rarely touch on a hardware wallet. In Telegram, your phone's passcode opens the wallet as well as your face does.

**No outside firm has audited Ryme yet.** It has been through security reviews of our own, and through the findings of public audits of wallets like it. [How it is built to be safe](docs/security.md) says what holds each promise, and what we know and accept.

## Check what is live

The Telegram app is built from a tag in this repo, byte for byte. Compare it yourself:

```sh
cd telegram && npm ci && npm run check:live
```

## Run it

| | You need | Command |
|---|---|---|
| Telegram app | Node 24 | `cd telegram && npm ci && npm run dev`, then open `localhost:5181/?sample=full&open` |
| iPhone app | Xcode 27, XcodeGen | `xcodegen generate && open Ryme.xcodeproj`, with the launch arguments `-sample full -open` |
| Server | Docker, Deno, Supabase CLI | `cd server && ./start.sh` |

Both apps start with sample money that way. **Without `sample` they are live wallets on mainnet.**

## Test it

```sh
cd telegram && npm run typecheck && npm test && npm run check:bundle
cd server && deno task unit
xcodebuild test -project Ryme.xcodeproj -scheme Ryme -destination 'platform=iOS Simulator,name=iPhone 17'
```

## Where things are

| Folder | What is in it |
|---|---|
| `Ryme/` | The iPhone app, SwiftUI. `Engine` has keys, quotes, signing and balances, `UI` the screens |
| `telegram/` | The same wallet as a Telegram Mini App, cut the same way, and its bot in `telegram/server` |
| `server/` | Points, the agent's relay and the shared book of moves, on Supabase |
| `RymeTests/Fixtures/` | What both apps have to agree on: the rules, the amounts, recorded answers |
| `docs/` | How it works and why. Start with [architecture](docs/architecture.md) |

## Security

Found something? [Report it privately](SECURITY.md), not in an issue. Ryme never asks for your seed phrase, and nobody who does is us.

## License

[GPL-3.0](LICENSE). If you ship a fork, its code has to be open too, under another name and with other artwork: the name Ryme, the cubes and the coins' own logos are not part of the license. [NOTICE](NOTICE.md) lists what comes from others.
