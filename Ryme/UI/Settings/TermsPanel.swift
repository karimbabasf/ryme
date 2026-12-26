import SwiftUI

struct TermsPanel: View {
    private let lines: [LocalizedStringResource] = [
        "Ryme is a tool. It never holds your money, and it can't move, freeze or return it.",
        "Your key stays on this phone. If you lose the phone and the seed phrase, the money is gone.",
        "Deleting the app does not delete your key. It stays locked in this phone's Keychain, and Ryme finds it when you install it again. Logging out deletes it.",
        "Your balance is held by NEAR Intents, and swaps, sends and receiving run on it. Ryme does not own it. It can be slow, stop, or have a fault that costs money.",
        // What 1Click really does with a fee was measured: it keeps half of what is asked for.
        Fee.ryme == nil
            ? "That service takes a small fee of a swap, already counted in the price you see. Ryme adds nothing."
            : "Ryme takes 0.25% of a swap and that service takes about the same. Both are already counted in the price you see. Sends and deposits pay nothing to Ryme.",
        "Prices shown are estimates. The minimum in the swap details is what you can count on.",
        "Points are counted on a server of Ryme's, once you said you understand. It keeps your wallet's public address, your swaps, sends and deposits, what the wallet is worth in dollars, and a number that stands for this phone. We don't record when you open Ryme. Settings turns points off, and then nothing about points is sent.",
        "Your moves are also kept on Ryme's server, locked with a key that only your seed phrase can make, so that every device with this wallet shows them, and the server sees only how many there are, how much space they take, when they change and when a device asks for them.",
        "The points server never gets your seed phrase, your password, your name or your chats. Ryme doesn't write down your IP address. The company that runs the server keeps it for a few days in its log of connections, as every one does.",
        "The agent answers through an AI model that NEAR AI runs, and only after you said yes. The model gets your messages, your balances, your recent moves and what you asked the agent to remember. All of it is encrypted on this phone. Ryme's server passes it on and can't read it. The model has to open it to answer you. To keep it fair, the server counts how many messages each phone sends, under the number that stands for this phone.",
        "When the agent looks up an address, a transaction, a coin or the news, this phone asks public services for it directly. They see what was looked up, and your IP address.",
        "The agent can be wrong. It only gets a move ready, and nothing moves until you approve it. Its chats are kept on this phone. Settings deletes them, sets limits, and switches it off, and then nothing is sent to the model.",
        "Points are not money. Ryme promises nothing for them and can change how they are counted.",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(lines.indices, id: \.self) { Text(lines[$0]) }
        }
        .geist(17)
        .lineSpacing(2)
        .foregroundStyle(Theme.dim)
        .fixedSize(horizontal: false, vertical: true)
    }
}
