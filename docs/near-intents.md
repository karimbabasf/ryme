# Notes on NEAR Intents

What we learned from building on 1Click, wallet-core and NEAR in December 2026, each seen live. Where the docs and the live service disagree, the service wins. The official docs: https://docs.near-intents.org

## Quotes
- `/v0/tokens`, `/v0/quote` and `/v0/status` work without a key. So does `/v0/submit-intent` with a payload you wrote and signed yourself. It wants exactly one transfer of one token.
- The signature in a quote does not cover `appFees`, `depositMode`, `confidentiality` or, on a live quote, the request's `deadline`. So compare the echoed request field by field as well.
- A quote exactly at the bridge's minimum is refused. Ask for minimum / (1 - slippage), rounded up.
- **A Bitcoin deposit has to be asked for as `1cs_v1:btc:native:coin`.** Asked for as `nep141:btc.omft.near`, the echo has the old name and the signature the new one, so it never verifies.
- Selling and sending `nep141:btc.omft.near` works, buying it says "No liquidity available". `nep141:nbtc.bridge.near` works.
- Deposit addresses live about four days, not one.
- `coingeckoId` is wrong on some tokens. Never group coins by it.
- A missing NEAR account answers 500. Ask NEAR first whether a named account exists.
- Some mistyped addresses get a normal quote: Dogecoin and old Bitcoin Cash with a wrong checksum. Check every address yourself.

## Paused networks
- A paused network answers "Quoting for this pair is not available" (400). Swaps inside the balance go on.
- `https://shield.chaindefuser.com/public/status` lists the open incidents: `scopeType`, `scopeValue`, `direction` (`*`, `deposit`, `withdraw`). It has no CORS header, so a page needs a small function in front of it.
- Treat it as news and let the quote decide. A list that is late must not stop anybody's money.

## Status
- `SUCCESS` with no payout transaction is still on its way.
- A deposit that is too small can be topped up at the same address until its deadline.
- `explorerUrl` is an empty string. Make the link from the hash.
- `KNOWN_DEPOSIT_TX` only comes for payments you told it about (`/v0/deposit/submit`).

## Signing `raw_ed25519`
- The signature covers the UTF-8 bytes of the payload: signer, `verifying_contract` `intents.near`, deadline, nonce, intents.
- The nonce has 32 bytes: `5628f6c6`, a version byte `00`, the salt (4), the deadline and the start in nanoseconds (u64, little endian), 7 random bytes.
- Read the salt from `current_salt` on `intents.near` each time. It changes.

## NEAR
- Gas is paid up front, at 0.001 NEAR for each Tgas or more. A transfer into the contract needs about 0.15 NEAR left over, or no node takes it.
- A NEAR one-time address takes tokens such as wNEAR, never plain NEAR.

## wallet-core 4.11.2
- The `Package.swift` inside the repository's 4.11.2 tag still downloads 4.2.9. Pin the release's own binaries by checksum, as `Packages/WalletCore` does.
- It accepts some addresses nobody should pay: segwit versions 2 to 16, Cardano staking keys, Ethereum addresses with a wrong checksum. `Ryme/Engine/Network.swift` has the rules on top.
- Its web build stops for good on some broken Zcash and Cardano addresses.

## The iOS simulator
- It enforces neither Keychain lock: an `.applicationPassword` item opens with a wrong password, and a `.biometryCurrentSet` item with no face enrolled. Only a phone proves those.

## An amount damaged by the compiler
Swift 6.4.4 (Xcode 27.3) without optimization can hand a `UInt128` to an async function wrongly: 3150000000000000000000000 arrived as 18905001160761837355008. It depends on how many words of arguments stand before it. Outside the app, 3 of 24 patterns show it with `-Onone` and none with `-O`, and shipped builds are `-O`.

That is no proof for every layout. After a change to the stored properties of a type that is passed beside an amount, run the money tests both ways: as they are, and with `SWIFT_OPTIMIZATION_LEVEL=-O SWIFT_COMPILATION_MODE=wholemodule`.
