# How Ryme is built to be safe

The goal: with the same care, as safe as a hardware wallet in everything a phone allows, and honest about the two things it doesn't.

## What we promise, and what holds it

Each line has a test that goes red when the promise breaks. iPhone tests are in `RymeTests` and `RymeUITests`, Telegram's in `telegram/test`.

| Promise | How | Tests |
|---|---|---|
| **The key never leaves the device** | Made on the phone. Kept in the iPhone's Keychain (this phone only, never in a backup), or in Telegram's secure storage. No server ever gets it, and nobody watches what you tap | `VaultTests`, `vault.test.ts` |
| **Two locks** | Face ID opens one copy, and on the iPhone a newly added face makes that copy useless. The password opens another, by math and not by a check: scrypt, then the sealed copy | `VaultTests`, `vault.test.ts` |
| **You sign what you see** | The quote's signature is checked, then every field that moves money against your request, then the price against a second source, where one answers. More than 3% lost and it is refused | `QuoteTests`, `SafetyTests`, `quote.test.ts` |
| **A typed amount can't slip** | Dot or comma, both apps read the same list the same way in 17 languages. A pasted `1.234` in a language where the dot could be either is asked about, not guessed | `amounts.json` |
| **A mistyped address goes nowhere** | Checked on the phone by each network's own rules. One that only looks like somebody you paid is refused, and so is a payment code with a memo we can't send | `NetworkTests`, `SendAttackTests`, `addresses.test.ts`, `lookalike.test.ts` |
| **Nothing moves without your yes** | One face or password for each move. Leaving the app, or changing anything, calls it off | `ApprovalTests`, `approval.test.ts` |
| **Nothing is paid twice** | A move is written down before it is sent. After a lost answer that coin waits until the chain has said whether it ran. Your other devices are asked first, for up to two and a half seconds | `SpendTests`, `BookHoldTests`, `approval.test.ts` |
| **The seed phrase stays yours** | Shown only after Face ID or the password (in Telegram, the password), and gone when you leave the app. The iPhone app also hides it after a screenshot and while the screen is recorded, and on an iOS with known holes it asks for an update before a phrase is made, typed or shown | `SeedPhraseTests`, `vault.test.ts` |
| **The agent can't move money** | It fills in a card. Code, not the model, checks that you asked for it, and only your face or password sends it | `MoneyRulesTests`, `BrainTests`, `test/agent` |
| **Our server can't either** | It holds no key and signs nothing. The agent's questions and the book of moves reach it locked | `server/tests/live` |

The agent's rules, the vault and the book were also tested the other way round: guards were taken out one at a time, and each time a test had to go red (`tools/mutate-money-rules.py`, `telegram/tools/mutate-agent.py`).

## What no phone wallet can promise

- **A phone is online.** Malware that owns iOS itself can reach what the wallet can. A hardware wallet is a separate machine.
- **In Telegram, code comes from a web host.** Whoever took over our host account could serve another page. Every hour a public job builds the last release from this repository and compares each of its files and all headers with the live ones, and you can run the same: `npm run check:live`. It can't see a file that was added, a page that is served to some people only, or what the bot's functions hold.

Use a hardware wallet for savings you rarely touch, and Ryme for money you use.

## What the bot never does

It never asks for a seed phrase or a password, and there is no place in the chat for either. Its reminder to back up says so, and its button only opens Ryme, where the phrase still needs the password. A message that asks you to type your phrase is not from Ryme.

## What we know and accept

- **In Telegram, the phone's passcode opens the wallet as well as Face ID does.** Telegram's secure storage is made that way. It opens the signing keys and never the seed phrase, which needs the wallet's own password. The iPhone app doesn't accept the passcode.
- **In Telegram for Mac**, an assistant somebody installed and gave full access can run script in any Mini App. So the seed phrase is never shown there and a wallet can't be made there. Touch ID or the password still stands before every move.
- **Telegram Desktop, Telegram Web and Android are closed**, because they have no place that is safe enough for a key, or none we have proven.
- **NEAR Intents holds the balance** in its contract. A fault there reaches Ryme too, and only its makers can fix it.
- **Two devices that approve the same coin within the same second** can both go through. So can two while Ryme's server doesn't answer, because then neither hears of the other. The wallet never waits for our server.
- **The points key** is easier to get at than the signing keys, because it works without a face. Whoever has it can read your history and make a coin wait. They can't move money or choose where it goes.
- **The seed phrase in the iPhone app** is sealed under the password with wallet-core's lighter setting (scrypt N 16384), because the library has no other for a phrase it is given. The copy never leaves the phone's Keychain, and a good password still matters.

## What our servers know

| | Kept | Never seen |
|---|---|---|
| Points, only after a yes in the app | The wallet's public address and what it swaps, sends and gets | Seed phrase, keys, chats, a name |
| Agent's relay | How many questions a phone or Telegram account asked today | The question and the answer |
| Lookups for the agent, in Telegram only | How many today. The server passes on what the agent looks up (an address, a transaction, a search word), sees it on the way, and writes none of it down | Seed phrase, keys, the chat itself |
| Book of moves | Sealed records, their size and number | What is in them, or whose wallet it is |
| The bot's messages | Your Telegram number beside the address money is awaited at. A one-time address until the money is there, 4 days at most. Your own GRAM or NEAR address, once Receive has shown it, until the end of the next day. Each a day longer in the queue | Seed phrase, keys, amounts from the phone |
| The bot's reminders: points are full (only after a yes to points), and a seed phrase that is not backed up | Your Telegram number, its language and which of the two, until the message is sent: about a day and a half for points, a month at most for the seed phrase. A day longer in the queue. Beside it the time you last claimed or said something about a backup, without your number, for 3 or 5 days | A wallet's address, the seed phrase, how many points |
| Openings | One more on today's count, without a name or an address | Who it was |

The host's own log keeps IP addresses for up to 7 days.

## How a release goes out

- Only a commit that is on GitHub's `main` can be deployed, and only release tags that lead back to `main` are ever built.
- The deploy builds in a clean checkout and then compares every live file with that build.
- Packages are pinned by exact version and checksum, and scanned every week for known holes. wallet-core is pinned by checksum.
- The page loads code from its own address only (`Content-Security-Policy`, `default-src 'none'`).

## Reviews

**No outside firm has audited Ryme yet.** What there has been, all in December 2026:
- Security reviews of our own, done by AI agents that had not written the code: of the iPhone app, the Telegram app, the server, the agent and the book of moves. Every Critical and High they found is fixed. So is every Medium, but for the ones listed above as known. The last one, of the version this repository starts with, found no way to sign or send anything but what was approved.
- A pass through the public audits and incidents of wallets like this one, each finding tried against Ryme: Cure53 on Gem Wallet (October 2026), and the audits of Rabby, Safely, Kraken's and Uniswap's wallets. It found no way to a key and three serious gaps in how we release. They are closed, and the section above is the result.

Something we missed? [Tell us privately](../SECURITY.md).
