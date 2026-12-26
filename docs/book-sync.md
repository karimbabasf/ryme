# The book of moves

Every device that holds the same wallet (the iPhone app, the Telegram app on a phone or a Mac) writes its own moves to Ryme's server, sealed, and reads what the others wrote. Then all of them show the same history, and one can't pay what another may have paid already. Balances come from the chain and need none of this.

This is the protocol both apps follow. The code is `Ryme/Engine/Book` and `telegram/src/engine/book.ts`, and `server/tests/fixtures/book-vectors.json` holds the values every side is tested against.

## In short
- One sealed record per move, filed under the move's id, so two devices never write over each other's moves.
- Only the device that made a move ever writes its record. The others read it, merge it into their own copy, and keep what they learn about it to themselves.
- The key that seals, the key that signs and the book's name all come from the seed phrase, so the words bring the book back on any device. Logging out deletes nothing on the server.
- In any approval the app reads the book, for two seconds at most and once more for half a second at least after the face, so the "already sent" and "may have gone" checks see the other devices' moves. Without an answer it goes on as before. Nothing about the book ever stops the wallet.

## Keys
All of them come from the points secret: the 32 bytes the points key is made of, which both apps already keep beside the wallet without a face.

| What | How | Vector (`book-vectors.json`) |
|---|---|---|
| points secret | HKDF-SHA256(BIP39 seed, no salt, info `ryme points 1`, 32 bytes). The same as `PointsKey` today. | `points.secret` |
| seal key | HKDF-SHA256(points secret, no salt, info `ryme book 1`, 32 bytes), used as an AES-256-GCM key | `book.seal` |
| sign key | HKDF-SHA256(points secret, no salt, info `ryme book sign 1`, 32 bytes), used as an Ed25519 private key (the RFC 8032 seed) | `book.sign` |
| book id | lowercase hex of the sign key's 32-byte public key. The server files the book under it, and the same key proves every request. | `book.id` |

The vectors start from "abandon abandon ... about": `seed` is its BIP39 seed (no passphrase), `points.key` is the points key both apps already test (`6ad5627a...571d60`).

In Swift: `PointsKey.book(_:)` and `BookKeys`.

A wallet whose points secret is not kept yet (one from before points, until its password is typed once) has no book until it is.

## A sealed record
`blob` = base64 of: one byte `0x01`, then a random 12-byte nonce, then AES-256-GCM of the record's text under the seal key: the ciphertext and its 16-byte tag. The associated data is the UTF-8 text `ryme book record 1\n` followed by the record's id.

`sealed` in the vectors is one record with a fixed nonce (`01 02 ... 0c`), so a seal can be checked byte for byte. Never use a fixed nonce outside a test.

Opening: a first byte other than 1, fewer than 29 bytes, or a tag that does not check means the record is passed over: never merged, never shown, and the cursor still moves past it. A blob longer than 16,384 characters is never sent (the server refuses it); such a move is marked as sent and tried again only when it changes.

## The record
The text is a JSON object: the move as the Telegram app keeps it (`telegram/src/engine/activity.ts`, `Move`). Optional fields are left out when they have no value, never `null`. A reader ignores fields it does not know.

| Field | Type | Notes, and the iPhone's name where it differs |
|---|---|---|
| `id` | lowercase UUID | The same as the record's id. iPhone: `id.uuidString.lowercased()`. |
| `account` | 64 hex | The NEAR Intents account. A record of another account is passed over. |
| `kind` | `swap`, `send`, `deposit`, `nearDeposit` | |
| `date` | integer, ms since 1970 UTC | Every time in a record is whole milliseconds. iPhone: `Int64((date.timeIntervalSince1970 * 1000).rounded())`. |
| `out`, `into` | Money | |
| `atLeast` | Amount | |
| `network` | network id | The same 21 ids in both apps (`eth` ... `ton`, `stellar`). |
| `recipient`, `comment` | text | `comment` is Telegram's (GRAM sends). |
| `legs` | 1 to 12 Legs | Never changes length. |
| `transaction` | `{hash, bytes, nonce, lastBlock}` | `bytes` base64, `nonce` decimal text (iPhone: `UInt64` as text), `lastBlock` integer. |
| `isUntold`, `isWarned` | true or left out | `isWarned` is Telegram's. |
| `seen` | `underWay`, `short`, `held`, `over` | Telegram's. |
| `card`, `instead` | text, list of text | Chat cards. |
| `rev` | integer from 0 | The maker's change counter. Always present. |

Money is `{symbol, amount, asset?}`. Amount is `{units, scale}`: `units` decimal digits as text, `scale` an integer from 0 to 64 (iPhone: `decimals`).

A Leg is `{address, memo?, out, into?, atLeast?, nonce?, ton?, deadline, closes?, state, isFailed?, isConfirmed?, received?, landed?, refunded?, cameAs?, settledAs?, paidOutAs?, receipt?}`. `state` is one of `waiting`, `short`, `checking`, `moving`, `done`, `returned`, `held`, `neverLeft`, `expired`. `isFailed` is only there while `state` is `held`: the swap service itself said FAILED, and it goes away when the service says something else. `ton` is `{boc, body, seqno, until}` (`until` in seconds), Telegram's own GRAM payments. The iPhone may add its own leg fields `hash`, `found` (Amount) and `told`; the Telegram app reads past them. No record carries a page: whoever shows one makes it from the hash or the address.

The iPhone reads `seen` and never writes it. So a move from another device that is already over gets no card on Home in the Telegram app, unless somebody watched it under way in that session. It is in Activity.

The Telegram app also passes over a record with a text over 256 letters (40 for a symbol, 100 for a card or a transaction's hash, 8,192 for `boc`, `receipt` and `bytes`), or a list of more than 20 texts. Whoever writes stays inside that: the iPhone cuts its lists of hashes and cards to 20 and a symbol to 40 letters, and leaves out a hash over 256 letters and a receipt over 8,192.

A reader passes a record over when it is not JSON, its `id` or `account` is not what it should be, a state, kind or `seen` is unknown, `units` is not plain digits, `scale` is over 64, a time is not a whole number from 0, `legs` is empty or longer than 12, the network is unknown, `rev` is missing, or the transaction's `nonce` is not digits.

## Who writes what
Each record is written by the device that made the move, and by no other. That keeps every app from writing over fields it does not know (the iPhone has no GRAM proof, the Telegram app no `found`), and two devices never race over one record.

Each app keeps two marks of its own on a move, never in a record:
- `elsewhere`: it came from the book. Such a move is never sent.
- `inBook`: the `rev` the book has of it, as far as this device knows.

`rev` goes up by one with every change to a move made here (Telegram: `MoveStore.change`; iPhone: `ActivityStore.change`, when the entry differs). A change to an `elsewhere` move (a status asked of 1Click, "seen", a warning given) stays on this device and does not touch `rev`.

Sending: every move made here whose `rev` is not its `inBook`, twenty to a `put`. After a 200, `inBook = rev` for each one whose `rev` did not change meanwhile.

When the Telegram app syncs:
- when the wallet opens (behind the lock too), and after a restore or a new wallet;
- a new move at once, beside handing it over and never before it: the other devices have to know of it even when the app is closed right after;
- any other change 300 ms after the last one;
- every 30 seconds while Home or Activity is in sight;
- in every approval, beside the live price, and before NEAR is brought in: a read with a two-second deadline (`Wallet.approve`, `bringInNear`).

The service holds only these calls. Everything else (the keys, the 30 seconds, the write hook) is in `book.ts`, which loads the first time the book is asked for, so the first page carries nothing of it. A book chunk that could not be fetched is asked for again next time.

The iPhone does the same. Its read before an approval is at the start of `Wallet.approve`, before `isPaid` and `knowTheLast(of:)`, and at the start of bringing NEAR in. A swap and a send read once more after the face, because the price and the face can take two minutes and the other device may be quicker. That look gets what the first one left of the two seconds, and half a second at least: a first look that was slow must not be the only one. So a book that says nothing is asked twice and costs an approval two and a half seconds at most, and without an answer the money goes as before. (NEAR brought in needs no second read: both devices sign the same nonce, so one of the two can run.) In both apps a record that comes later than the two seconds still counts: the step that writes a new move down looks at what is on record by then, and another device's move of the same coin that could still run stops it before anything is sent.

## Putting a record together with what is here
1. A record of a move made here (no `elsewhere` mark): nothing changes. Each device sees its own records come back.
2. A move that is not here: it comes in as `elsewhere`, among the others by `date`, newest first, and nothing that was here moves. Then the usual trim (the newest 300 and every one still open).
3. An `elsewhere` move that is here: nothing changes unless the record's `rev` is higher than the one here (an older record played back by the server is old news), and nothing changes when the number of legs differs.
4. Leg by leg: this device's leg stays when it has ended (`done`, `returned`, `neverLeft`), or when it has come further. Otherwise the record's leg. How far: `waiting` and `checking` 0, `expired` 1, `short` 2, `moving` and `held` 3, an end 4. So an end is never undone, and a tie goes to the maker. `merge.legs` in the vectors is the table both apps test.
5. Everything else comes from the record, except: `isUntold` only while both say so, `isWarned` once either says so, and `seen` the later of the two (`underWay`, then `short` or `held`, then `over`).
6. Then what arrived is what the legs say, once no leg is open (`settle`).
7. An end that another device names holds a coin back for eight minutes at most, counted by NEAR's clock from the first approval that looks at it, and is never put off by a later record. NEAR on its way in counts only when this wallet's key signed its transaction. Another device's deposit address counts as the wallet's own only with 1Click's signature over it.

Why eight: a transfer lives for three minutes, so one that was signed before now is over by then, and five are what any clock may be off here. A send that was really signed is never cut short. The cut end is written down, so a whole ladder of planted ends is over at once. On the iPhone: `Wallet.bounded`, `NearProof.isSigned`, `Wallet.isSignedFor`, and `BookHoldTests`.

Moves of another device are tracked like any other: 1Click and the chain are asked about them, and the same signed bytes may go again (they are the same transfer). Legs with `ton` and no `receipt` are Telegram's own GRAM payments: the iPhone can't ask about them and leaves them as the book says.

The bot that tells a Telegram account about arrivals is not told about moves of another device: it learns no address it did not learn before.

## The server
`POST {server}/functions/v1/book/code`, `/book/put`, `/book/since`. JSON bodies. CORS only for Ryme's page, like `points`.

Every request but `code` carries `X-Ryme-Signature`: base64 of the Ed25519 signature, by the sign key, of the UTF-8 text `Ryme book request\n` + path (`/book/put` or `/book/since`) + `\n` + the lowercase hex SHA-256 of the exact body bytes sent. Nothing else: no `X-Ryme-Telegram`, no App Attest, no wallet address. `request` in the vectors is one signed body.

| Path | Body | Answer |
|---|---|---|
| `/book/code` | `{}` | `{code}` |
| `/book/put` | `{book, code, records: [{id, blob}]}`, 1 to 20 records, no id twice | `{code}` |
| `/book/since` | `{book, code, cursor}`, cursor as decimal text, `"0"` at first | `{records: [{id, blob}], cursor, more, code}` |

- Every answer carries the next code. A code works once and for five minutes: use one within four, or ask `/book/code`.
- `since` answers in whole writes, oldest first, up to 100 writes a page. Keep its `cursor` per wallet, written in the same step as the moves the page brought, and ask again while `more` is true. A book nobody wrote to answers `{records: [], cursor: "0", more: false}`.
- Both apps keep the cursor in the file of the moves, so a lost file is read again from the start. On the iPhone that is `activity.json`.
- A cursor is `0` or up to 15 digits. The server takes no other one back, so one of another form is an answer nobody can read, and is not kept.

| Status | `error` | What to do |
|---|---|---|
| 400 | `malformed` | A bug: stop until the next turn. |
| 401 | `code` | Get a fresh code and try once more. |
| 401 | `signature` | A bug: stop until the next turn. |
| 404 | `not_found` | Wrong path. |
| 413 | `too_large` | A body over 21 times 16,384 bytes. |
| 429 | `busy` | New books for today are used up. Try at the next turn. |
| 429 | `writes` | This book's writes for today are used up. Reading still works. |
| 500 | `trouble` | Try at the next turn. |

Every no, and no answer at all, means: go on without the book. It never stops a move or a screen.

An answer is read only up to a bound, counted while it comes in: 2 MiB for `put` and `since` (a page is never more than the whole book), 1 KB for `code`. A longer one is no answer, and the rest of it is never read (`HttpRequest.most` in `telegram/src/engine/http.ts`). Without it, a server could make the app read hundreds of megabytes on every opening and before every approval.

Limits (`server/supabase/functions/_shared/config.ts`): 20 records a write, 16,384 base64 letters a record, 1 MiB a book (a full book forgets its oldest writes, and the last write always stays), 500 writes a book a day, 200 new books a day over all devices. A record counts its letters and 400 bytes more toward the megabyte: its row and two index entries take that on disk (379 bytes for the smallest record, measured), and counted by letters alone a book of the smallest records took 9.5 times its megabyte. A full book keeps about 340 moves of 2,600 letters, a usual size.

## What the server knows, and what it can't
| It keeps | It can't read |
|---|---|
| The book's id, which is its signing key | Anything in a record: coins, amounts, addresses, states, cards |
| For each move a random id, a sealed record and its size | Which wallet a book belongs to: nothing in a request or a table names it |
| A number that goes up with every write of a book, and what the book takes in bytes | Who is asking: no Telegram name and no phone |
| Today: how often each book was written to, and whether it began today. Gone when the day is over. | |

What it can still learn: how many moves a book has, how big each record is (a move with more legs is bigger), and when records change, as the requests come in. No time is written into its tables for this: a time beside a write could be laid next to 1Click's times of the same wallet's moves in `ryme.moves`, and that would tie a book to a wallet. The host keeps every request's IP address and time in its own log (a day on Free, 7 on Pro), and a points request and a book request from one address minutes apart can be put together there. Postgres also keeps with every row the number of the transaction that wrote it, which grows over the whole database: whoever reads the database itself, not through the functions, can order book writes against points writes.

`server/tests/live/nameless.test.ts` lists every column with a date in it: `book_days.day` is the only one of the book.

## Attacks, and the test that holds each
| Attack | Held by | Test |
|---|---|---|
| Reading or writing a book with another key | The book is its key: `checkBook` | `server/tests/live/book.test.ts` ATTACK another key |
| Playing a signed request back | One-use code, used in the same step as the write or the read | ATTACK a request works once |
| A record of another wallet slipped into this book | Its seal key comes from that wallet's seed phrase | `telegram/test/book-sync.test.ts` takes no record the server slips in, `book.test.ts` another seed phrase |
| A record moved under another move's id | The id is sealed with it (associated data) | the same two |
| A record changed on the way, also one bit of an amount | AES-GCM's tag | `book.test.ts` changed anywhere by one bit |
| An old record played back | `rev`, and an end is never undone | `book-sync.test.ts` brings what the device learns later |
| Paying twice from two devices after a lost answer | The read before the approval, then `knowTheLast` | holds a payment on the other device, warns on the other device |
| A card paid on one device approved again on the other | The same read, then `isPaid` and `MoveStore.add` | pays a card once |
| Filling the database | 200 new books a day, 1 MiB a book with each record's row counted, 500 writes a day | ATTACK flood of new books, writes, full book, a book of the smallest records |
| An answer as long as the server likes, on every opening and before every approval | Answers read up to 2 MiB, counted while they come in | `book-sync.test.ts` reads no answer longer than a whole book, an answer longer than the request reads |
| Learning the wallet or who asks | Nothing of either is sent | tells the server a key, sealed records and a code |

## What it does not do
- **Two devices that approve the same coin within the same second**, before either record is in the book, both go. The book is read beside the price and again right after the face, so that second is all there is, unless the server doesn't answer.
- **A move signed without a connection** reaches the book when the app next reaches the server.
- **Whoever has the points key** can write records. So a record is shown and never chooses where money goes: an app hands out only addresses it asked for itself, and one record can make a coin wait for eight minutes at most. Such a person can delay money by writing on, and not take it. The end of that is the transfer's own signature in every record, which both apps have to write before either can ask for it.
- **A server that holds records back** takes the book away, and the apps are where they were without it. It can't make a move look paid or unpaid that wasn't.
- **Nobody can delete a book** yet. The app's terms say what it holds.
- **A day has room for 200 new books**, over all wallets. A script can use them up, and then a wallet made that day shares its history from the next day on that has room. No money depends on it, and books from before go on.
