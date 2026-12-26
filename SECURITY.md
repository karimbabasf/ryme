# Security

## Report a problem

Use **Security > Report a vulnerability** on GitHub. It is private: only the maintainers see it. Please don't open an issue or test on other people's wallets.

Say what an attacker needs, what they do step by step, and what they get. A test that fails is the best report.

A fix for anything that can cost somebody money goes before all other work, and we credit you if you like.

## What counts

- Anything that shows a key or a seed phrase, or signs something its owner did not see
- Money going to another address, in another amount, or twice
- A way past Face ID or the password
- Our server or the agent getting to do more than `docs/security.md` says

## What we know already

- Somebody who controls iOS or Telegram itself controls the wallet
- In Telegram, the phone's passcode opens the wallet as well as Face ID does
- NEAR Intents holds the balance in its contract, so a fault there reaches Ryme too

Ryme never asks for your seed phrase, by mail, in a chat or on a website.
