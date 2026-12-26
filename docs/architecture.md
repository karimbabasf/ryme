# How Ryme fits together

One wallet, two apps, one small server. The apps hold the key and decide everything about money. The server can be switched off and both apps still send, swap and receive.

```mermaid
flowchart TB
  subgraph device [On your device]
    UI[Screens] --> S[WalletService]
    AG[Agent: rules and tools] --> UI
    S --> E[Engine: keys, quotes, checks, signing]
    E --> V[(Vault: Keychain or Telegram's secure storage)]
  end
  E -->|quotes, signed transfers| OC[1Click, the API of NEAR Intents]
  E -->|balances, nonces| NEAR[NEAR nodes]
  E -->|second opinion on prices| HL[Hyperliquid]
  E -->|sealed book, points| R[Ryme's server]
  AG -->|locked questions| R --> AI[NEAR AI Cloud]
  OC --> NI[(intents.near holds the balance)]
```

## The parts

| Part | What it does | What it must never do |
|---|---|---|
| `Ryme/Engine`, `telegram/src/engine` | Keys, vault, quotes, checks, signing, balances, history | Trust a service about where money goes |
| `Ryme/UI`, `telegram/src/ui` | Screens. They only know `WalletService` | See a key, or decide about money |
| `Ryme/Engine/Agent`, `telegram/src/agent` | Reads prices, chains and news, and fills in a card | Approve anything |
| `server/supabase/functions` | Points, the agent's relay, the sealed book of moves | Hold a key, or read a question or a book |
| `telegram/server` | The bot: "your deposit landed", "points are full", "back up your seed phrase" | Hold a key, ask for a seed phrase, or keep a list of who owns which wallet |

The two apps are cut the same way, file by file. What both have to agree on is in `RymeTests/Fixtures` and `server/tests/fixtures`, and tests on each side read the same file: the fee and the limits (`rules.json`), how a typed amount is read (`amounts.json`), and the sealed book (`book-vectors.json`).

## What happens in a swap

1. **You type.** `amounts.json` says how: `1,5` and `1.5` are the same number, and a pasted `1.234` that could mean two things in your language is asked about, not guessed.
2. **A price to look at.** 1Click is asked for a dry quote, which commits nobody. If NEAR Intents has paused a network, the page says so before you type.
3. **You approve.** Your other devices are asked whether they already paid this (`docs/book-sync.md`), and a live, signed quote is fetched beside that.
4. **The phone checks the quote.** 1Click's signature, then every field that moves money against what you asked for: coin, receiver, amount, the least you get, fees, deadline. Then the price against a second source, where one answers. One thing off and nothing is signed. If the price got worse than what you saw, you are asked again.
5. **Face ID or the password.** It opens the signing key for this one move.
6. **Written down first, then sent.** The signed transfer goes into the history before it goes out, so an app that is closed halfway still knows about it.
7. **Followed to the end.** An answer that is lost is never called a failure. The coin waits until the chain has said whether the transfer ran.

A send is the same with an address in it. Each address is checked on the phone by its own network's rules, because the services accept some mistyped ones.

## Where the balance is

In `intents.near`, the contract of NEAR Intents, under an account that is your public key. No account of ours is in between. In Telegram, GRAM sits at the wallet's own TON address instead.

## Keys

| | |
|---|---|
| Seed phrase | 12 words, BIP39, made on the phone |
| NEAR Intents account | `m/44'/397'/0'`, Ed25519 |
| TON (Telegram app) | `m/44'/607'/0'`, wallet v4R2 |
| Points key, book of moves, chats | Derived from the seed with HKDF under names of their own. None can sign a transfer |

The iPhone app uses Trust Wallet's [wallet-core](https://github.com/trustwallet/wallet-core) 4.11.2 for words, derivation and address checks, pinned by checksum. The Telegram app uses the [noble and scure](https://paulmillr.com/noble/) packages.

## The agent

The model can name a coin, an amount and an address. Code decides what becomes of it: the amount has to be in your own words, the address in what you typed or in somebody you paid before, and text from a web page is never a wish. What comes out is a card with a button, the same as the one you would fill in yourself. Nothing the model says can press it.

Questions are locked on the phone for one machine at NEAR AI Cloud, after the phone has checked the hardware's own proof of what runs there. Ryme's relay sees who asks how often, and not what. In Telegram, where a page may not call every service itself, the lookups for an answer (an address, a transaction, a search word) go through our server, which passes them on and keeps none.

Next is private inference on [Arcium](https://arcium.com). It is not in the code yet.

## More

- [How it is built to be safe](security.md)
- [The book of moves](book-sync.md): how the devices of one wallet share a history that the server can't read
- [Notes on NEAR Intents](near-intents.md): what the live services do that their docs don't say
