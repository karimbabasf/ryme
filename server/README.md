# Ryme's server

Counts points, knows the phones, and shows the owner his numbers. One Supabase project: a database nobody can reach from outside, and a few functions that are its only door. Live since 2026-12-20 for the iPhone app and the Telegram app, which both keep working as wallets without it.

| Function | Who may ask | What it does |
|---|---|---|
| `device` | any phone | takes in a phone that Apple vouches for (App Attest), and adds one to the day's openings, without a name or a proof |
| `relay` | a phone Apple vouches for, or somebody Telegram vouches for | carries the agent's locked questions to NEAR AI and the answers back, 150 a day and 20,000 over all phones, and can read neither |
| `look` | somebody Telegram vouches for | asks a public service for the Telegram app, from a closed list (`look/hosts.ts`), 400 a day and 20,000 over all, 25 MB of answers each |
| `points` | a wallet's points key | `hello` after the yes and after a move, `visit`, `claim`, `check` |
| `book` | the key a book of moves is named by | keeps each device's moves sealed, so the wallet's other devices read them (`../docs/book-sync.md`) |
| `daily` | the hourly job | reads who still holds $25 today |
| `numbers` | the owner's login | everything on the numbers page |

## Run it on a Mac
Needs Docker, the Supabase CLI (2.116) and Deno.

```sh
./start.sh            # a fresh database, pretend 1Click and NEAR (the tests bring them)
./start.sh real       # the same with the real ones
deno task sample      # fills it with a made-up Ryme of 110 days
deno task numbers local   # the numbers page: owner@example.com, "a long enough password"
```

## Test it
```sh
deno task unit        # signatures, App Attest, 1Click's answers
deno task live        # everything against the running server, the attacks included
```

## Put it online
```sh
./deploy.sh --dry-run   # what would go since the last tag. Changes nothing
./deploy.sh             # migrations, then functions, after a typed yes. Real people use it
./deploy.sh --check     # only asks the live functions whether they answer
```

It takes only what is on GitHub's main, and leaves a tag `server-<date>-<time>`. A migration that is live is never edited or taken back: it gets a new one after it. To go back with the functions, revert on main and deploy again.

What the owner fills in is one file, `supabase/functions/_shared/ryme.json`. Both apps read the same one. `make-login.sh` makes the one login for the numbers page and puts its password into the Keychain.
