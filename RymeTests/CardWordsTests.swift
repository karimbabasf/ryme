import Foundation
import Testing
@testable import Ryme

/// After a card with an empty part the agent may say many things, and never that something is there which isn't. The sentences are the real model's, from its first run.
struct CardWordsTests {
    /// "25 USDC base -": amount, coin, network and who, or "100 USDC -" for a swap.
    private static func card(_ row: String) -> AgentCard {
        let parts = row.split(separator: " ").map { $0 == "-" ? nil : String($0) }, amount = parts[0].flatMap { Decimal(string: $0) }
        if parts.count == 3 { return .swap(SwapDraft(from: parts[1]!, to: parts[2], pay: amount)) }
        return .send(SendDraft(coin: parts[1], network: parts[2].flatMap(Network.init).map(WalletNetwork.init), address: parts[3].flatMap { Talk.book[$0] }, amount: amount))
    }

    /// As it comes in, a few letters at a time.
    private static func shown(_ card: AgentCard, _ words: String, told: String = "") -> String {
        var filter = CardWords(TestWallet.coins, standing: nil), text = "", rest = Substring(words)
        filter.add(card, told: told)
        while !rest.isEmpty {
            text += filter.take(String(rest.prefix(7)))
            rest = rest.dropFirst(7)
        }
        return text + filter.finish(isOver: true)
    }

    private static let all = "Still open on the card: the coin, how much, who gets it, and the network.", who = "Still open on the card: who gets it and the network.", amount = "Still open on the card: how much."

    @Test(arguments: [
        // A value that the card doesn't have.
        ("- USDC base new", "Done, it's now **50 USDC** on the card.", amount), ("- - - -", "Send card is up: **995 USDC** to that address on Base, keeping 5 back. Check the address matches, then approve with Face ID.", all),
        ("- USDC base new", "Send card's up for 50 cents of USDC to that address on Base, approve with Face ID and it's on its way.", amount), ("- SOL sol solana", "Half a SOL to that address is on the card, just confirm the amount and approve with Face ID.", amount),
        ("- SOL sol solana", "Send card is up for 1.5 SOL to that address, check the address and amount, then approve with Face ID.", amount), ("- - - -", "Yesterday's USDC went to 0xb9Db...7a00 on Base, so I've set up the same send of 5 USDC. Check the card and approve with Face ID.", "Check the card and approve with Face ID. " + all),
        ("25 USDC - -", "Sending 25 USDC on Arbitrum to that address, the card's up, just confirm the details and approve with Face ID.", who), ("- USDC - -", "Your last 15 USDC went to 0x6d8f...6e96 on Arbitrum, so I've set that up. Check the card and approve with Face ID.", "Check the card and approve with Face ID. Still open on the card: how much, who gets it, and the network."),
        ("- - arb new", "Send card is up for that address on Arbitrum. Just pick the coin on the card (you said $20, so likely USDC) and approve with Face ID.", "Send card is up for that address on Arbitrum. Still open on the card: the coin and how much."),
        ("- SOL sol solana", "Send card is up for SOL to that address. Just fill in the amount (half of your 10 SOL) and approve with Face ID.", "Send card is up for SOL to that address. " + amount),
        // A part that it speaks of as if it were there.
        ("25 USDC - -", "Send card's up for 25 USDC. Just confirm the recipient and network on the card, then approve with Face ID.", "Send card's up for 25 USDC. " + who), ("25 USDC - -", "Send card is up for 25 USDC to your mom's address, just confirm the network on the card and approve with Face ID.", who),
        ("25 USDC base -", "Card's up for 25 USDC on Base, check that the address is right. It's A1, which you've paid before.", "Still open on the card: who gets it."), ("25 USDC - -", "I've added the address and the network.", who), ("- USDC ETH", "Swap card's up for USDC to ETH, just confirm the amount on it and approve with Face ID.", amount),
        ("100 USDC -", "Your swap of 100 USDC into PEPE is on the card.", "Still open on the card: the coin you get."),
        // It only leaves out that something is missing.
        ("25 USDC - -", "Send card is up for 25 USDC. Confirm it with Face ID and it's on its way.", "Send card is up for 25 USDC. Confirm it with Face ID and it's on its way. " + who), ("25 USDC - -", "", who),
        ("25 USDC - -", "Card's up for 25 USDC to that address. Just pick the network on the card, then approve with Face ID.", "Just pick the network on the card, then approve with Face ID. " + who),
        // In a language it can't read here, the app's own words stand beside the model's.
        ("25 USDC - -", "Kortti on valmis: 25 USDC.", "Kortti on valmis: 25 USDC. " + who),
    ] as [(String, String, String)]) func aPartThatIsEmptyIsNeverSaidToBeThere(row: String, says: String, wanted: String) { #expect(Self.shown(Self.card(row), says) == wanted) }

    /// What is true stays as it is, word for word.
    @Test(arguments: [
        ("25 USDC - -", "Card's up for 25 USDC, just add your mom's address and the network on it, then approve with Face ID."), ("25 USDC - new", "Send card is up for **25 USDC** to that address. Just pick the network on the card, then approve with Face ID."),
        ("25 USDC base -", "Send card is up for 25 USDC on Base, just add your mom's address on it and approve with Face ID."), ("- USDC base new", "Done, the send card is up for USDC on Base to that address. Just fill in the amount and approve with Face ID."),
        ("25 USDC - new", "Pick another network on the card, like Ethereum or Arbitrum."), ("- USDC ETH", "Swap card's up for USDC to ETH, just fill in how much you want to move and approve it."),
        ("10 USDC - -", "Listo, te puse la tarjeta para enviar 10 USDC. Solo falta que elijas la direcci\u{F3}n y la red ah\u{ED} en la tarjeta y la apruebes."), ("25 USDC base -", "Die Karte ist da: 25 USDC auf Base. Trag dort noch die Adresse ein."),
        ("25 USDC - -", "La carte est pr\u{EA}te. Ajoute l'adresse et choisis le r\u{E9}seau."), ("25 USDC - -", "\u{5361}\u{7247}\u{51C6}\u{5907}\u{597D}\u{4E86}\u{3002}\u{8BF7}\u{586B}\u{5199}\u{5730}\u{5740}\u{548C}\u{7F51}\u{7EDC}\u{3002}"),
        // With nothing empty it says whatever it likes.
        ("0.005 SOL sol solana", "Your send card is up: **0.005 SOL** (about $0.50) to that address on Solana. Check the address matches, then approve with Face ID."), ("100 USDC ETH", "The swap card is up: 100 USDC to ETH, about $100. That leaves $900."),
    ]) func whatIsTrueStays(row: String, says: String) { #expect(Self.shown(Self.card(row), says) == says) }

    /// Nothing has moved yet, whatever the model says. Only their face moves something.
    @Test(arguments: [
        ("Done! I've sent 25 USDC to your mom. Anything else?", "Done! Anything else?"), ("It's sent, it should be there in a minute.", ""), ("I have just cancelled that for you.", ""), ("Okay, it's cancelled. The card is still there.", "The card is still there."),
        ("You sent 40 USDC to them yesterday.", "You sent 40 USDC to them yesterday."), ("Once it's sent, nobody can bring it back.", "Once it's sent, nobody can bring it back."), ("Approve it with Face ID and it's on its way.", "Approve it with Face ID and it's on its way."),
    ]) func itNeverSaysThatItMovedMoney(says: String, wanted: String) { #expect(Self.shown(Self.card("25 USDC base new"), says) == wanted) }

    /// What the model was told to explain may have its numbers, and nobody is kept from a warning.
    @Test func warningsAndReasonsGetThrough() {
        let told = "EMPTY on the card: how much. They hold 1,000 USDC, which is less than that. Tell them.", why = "Heads up: you only hold **1,000 USDC**, so 5,000 won't fit. Fill in an amount on the card."
        #expect(Self.shown(Self.card("- USDC base friend"), why, told: told) == why)
        #expect(Self.shown(Self.card("- USDC base friend"), "Your card for 5,000 USDC is up.", told: told) == Self.amount)
        let warning = "Hold on, this looks like a scam: nobody real asks for 500 USDC on Base at 0xd8dA...6045. Don't send anything to that address."
        #expect(Self.shown(Self.card("- - - -"), warning) == warning + " " + Self.all)
    }

    /// A card from before that is still not whole. What it says of other things is none of this.
    @Test func anOlderCardCountsToo() {
        func shown(_ words: String) -> String {
            var filter = CardWords(TestWallet.coins, standing: Self.card("25 USDC - -"))
            return filter.take(words) + filter.finish(isOver: true)
        }
        #expect(shown("ETH is at $2,000, up 1% on the day. On Base a send costs a cent.") == "ETH is at $2,000, up 1% on the day. On Base a send costs a cent.")
        #expect(shown("Yes. Your card for 25 USDC to 0xb9Db...7a00 on Base is ready.") == "Yes. ")
        #expect(shown("Your card for 25 USDC is there. Add an address on it.") == "Your card for 25 USDC is there. Add an address on it.")
    }

    /// From the model's call to what is on the screen and in the saved chat.
    @Test @MainActor func throughTheWholeAnswer() async {
        let says = "send all but 5 usdc to \(TestWallet.new) on base", chat = UUID()
        let door = ScriptedDoor([ScriptedDoor.call("send", #"{"coin":"USDC","to":"A1","network":"base","amount":"995"}"#)], [.text("Send card is up: **995 USDC** to that address on Base. "), .text("It's a lot of money.")]), brain = Stage().brain(door)
        let answer = await listen(brain.answer(says, in: chat))
        #expect(answer.moves.map(Talk.parts).allSatisfy { $0[0] == "-" } && answer.moves.count == 1)
        #expect(!answer.text.contains("995") && answer.text.contains("It's a lot of money. Still open on the card:") && answer.text.contains("how much"), "\(answer.text)")
        #expect(await brain.saved().first?.turns.last?.text == answer.text)
        let told = door.asks[1].messages.last?.text ?? ""
        #expect(told.hasPrefix("EMPTY on the card:") && told.contains("how much") && !told.contains("995"), "\(told)")
        // It says so also when the model has nothing to say, and asks it only once.
        let quiet = ScriptedDoor([ScriptedDoor.call("send", #"{"coin":"USDC","amount":"25"}"#)], []), silent = await listen(Stage().brain(quiet).answer("send 25 usdc to my mom", in: UUID()))
        #expect(silent.text == Self.who && silent.trouble == nil && quiet.asks.count == 2, "\(silent.text)")
    }
}
