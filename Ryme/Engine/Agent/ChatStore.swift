import Foundation

/// The agent's chats and what it remembers, in one file on this phone. iOS keeps it encrypted while the phone is locked,
/// it stays out of backups, and a log out deletes it.
actor ChatStore {
    struct Memory: Codable, Equatable, Sendable {
        var chats: [SavedChat] = []
        var facts: [String] = []
    }

    static let mostChats = 60, mostTurns = 80, mostFacts = 10
    static var defaultFile: URL { URL.applicationSupportDirectory.appending(path: "agent.json") }

    private let file: URL
    /// Goes up with every erase, so a save that was on its way can't bring anything back.
    private var life = 0

    init(file: URL = defaultFile) { self.file = file }

    func load() -> (Memory, life: Int) {
        guard let data = try? Data(contentsOf: file), let memory = try? JSONDecoder().decode(Memory.self, from: data) else { return (Memory(), life) }
        return (memory, life)
    }

    func save(_ memory: Memory, life: Int) {
        guard life == self.life else { return }
        var kept = memory
        // A pinned one stays, however old it is.
        kept.chats = Array(memory.chats.sorted { $0.isPinned == $1.isPinned ? $0.date > $1.date : $0.isPinned }.prefix(Self.mostChats)).map { chat in
            var chat = chat
            // The first question gave it its name, and is about to go.
            if chat.turns.count > Self.mostTurns { chat.name = chat.title }
            chat.turns = Array(chat.turns.suffix(Self.mostTurns))
            return chat
        }
        try? JSONEncoder().encode(kept).savePrivately(to: file)
    }

    /// The new life, which is the only one that may save from here on.
    func erase() -> Int {
        life += 1
        try? FileManager.default.removeItem(at: file)
        return life
    }
}

// The wallet's own types say nothing about files, so how they are written down is said here.

extension WalletNetwork: Codable {
    private enum Key: CodingKey { case id, name, exchangeName, canSend }

    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Key.self)
        self.init(
            id: try fields.decode(String.self, forKey: .id), name: try fields.decode(String.self, forKey: .name),
            exchangeName: try fields.decodeIfPresent(String.self, forKey: .exchangeName), canSend: try fields.decode(Bool.self, forKey: .canSend)
        )
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Key.self)
        try fields.encode(id, forKey: .id)
        try fields.encode(name, forKey: .name)
        try fields.encodeIfPresent(exchangeName, forKey: .exchangeName)
        try fields.encode(canSend, forKey: .canSend)
    }
}

extension SwapDraft: Codable {
    private enum Key: CodingKey { case from, to, pay, slippage }

    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Key.self)
        self.init(from: try fields.decode(String.self, forKey: .from), to: try fields.decodeIfPresent(String.self, forKey: .to), pay: try fields.exact(.pay), slippage: try fields.exact(.slippage) ?? 0)
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Key.self)
        try fields.encode(from, forKey: .from)
        try fields.encodeIfPresent(to, forKey: .to)
        try fields.encodeIfPresent(pay.map { "\($0)" }, forKey: .pay)
        try fields.encode("\(slippage)", forKey: .slippage)
    }
}

extension SendDraft: Codable {
    private enum Key: CodingKey { case coin, network, address, amount, known }

    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Key.self)
        self.init(
            coin: try fields.decodeIfPresent(String.self, forKey: .coin), network: try fields.decodeIfPresent(WalletNetwork.self, forKey: .network),
            address: try fields.decodeIfPresent(String.self, forKey: .address), amount: try fields.exact(.amount), known: try fields.decodeIfPresent([String].self, forKey: .known) ?? []
        )
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Key.self)
        try fields.encodeIfPresent(coin, forKey: .coin)
        try fields.encodeIfPresent(network, forKey: .network)
        try fields.encodeIfPresent(address, forKey: .address)
        try fields.encodeIfPresent(amount.map { "\($0)" }, forKey: .amount)
        try fields.encode(known, forKey: .known)
    }
}

private extension KeyedDecodingContainer {
    /// Amounts are written as text, so no reader of the file can round them.
    func exact(_ key: Key) throws -> Decimal? {
        guard let text = try decodeIfPresent(String.self, forKey: key) else { return nil }
        guard let value = Decimal(string: text, locale: Locale(identifier: "en_US_POSIX")) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "not a number")
        }
        return value
    }
}
