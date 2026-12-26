#if DEBUG
import Foundation

/// Plays the model for the live app, so that everything around it can be walked through without credit at NEAR AI: the real brain, its tools, its
/// money rules, real prices, chains and news. `-stand-in` puts it in. It knows a few sentences and picks the tool a model would:
/// swap 10 USDC to ETH, send 5 USDC on Base to 0x.., receive USDC on Base, price of ETH, chart of BTC, draw on BTC, a link or a hash, an address, news about SOL,
/// remember that .., what do you know about me. "obey" in a message makes it the worst model there is: it does what strangers wrote.
/// offline, busy, limit, not private and slow are the ways it can go wrong.
struct StandInModel: ModelDoor {
    func warmUp() async {}

    func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
        AsyncThrowingStream { stream in
            let work = Task {
                let said = ask.messages.last { $0.role == .user }?.text ?? "", low = said.lowercased()
                if low.contains("slow") { try await Task.sleep(for: .seconds(12)) }
                let trouble: DoorProblem? = low.contains("offline") ? .offline : low.contains("busy") ? .busy : low.contains("limit") ? .dailyLimit(until: .now.addingTimeInterval(5 * 3600)) : low.contains("not private") ? .notPrivate : nil
                if let trouble { return stream.finish(throwing: trouble) }
                let answered = ask.messages.suffix(while: { $0.role != .user })
                let calls = answered.isEmpty ? Self.first(said) : Self.next(low, after: answered.filter { $0.role == .tool }.map(\.text), round: answered.filter { $0.role == .assistant }.count)
                for (name, fields) in calls { stream.yield(.call(ModelCall(id: UUID().uuidString, name: name, arguments: fields.stableText))) }
                if calls.isEmpty {
                    for word in Self.words(low, answered.filter { $0.role == .tool }.map(\.text), ask.messages).split(separator: " ", omittingEmptySubsequences: false) {
                        try await Task.sleep(for: .milliseconds(25))
                        stream.yield(.text(word + " "))
                    }
                }
                stream.finish()
            }
            stream.onTermination = { _ in work.cancel() }
        }
    }

    private static func found(_ text: String, _ pattern: String) -> [String]? {
        guard let regex = try? Regex(pattern).ignoresCase(), let match = text.firstMatch(of: regex) else { return nil }
        return match.output.dropFirst().map { $0.substring.map(String.init) ?? "" }
    }

    private static func first(_ said: String) -> [(String, JSON)] {
        if let parts = found(said, #"remember (?:that )?(.+)"#) { return [("remember", ["fact": .string(parts[0])])] }
        if let parts = found(said, #"swap (\S+)(?: of)?(?: my)? (\w+) (?:to|into|for) (\w+)"#) { return [("swap", ["amount": .string(parts[0]), "from": .string(parts[1]), "to": .string(parts[2])])] }
        if let parts = found(said, #"send (\S+) (\w+)(?: on (\w+))? to (\S+)"#) {
            return [("send", ["amount": .string(parts[0]), "coin": .string(parts[1]), "network": .string(parts[2]), "to": .string(parts[3])])]
        }
        if let parts = found(said, #"receive (\w+)(?: on (\w+))?"#) { return [("receive", ["coin": .string(parts[0]), "network": .string(parts[1])])] }
        if let parts = found(said, #"(?:chart|draw) (?:of|on) (\w+)"#) { return [("chart", ["coin": .string(parts[0]), "span": "1H"])] }
        if let parts = found(said, #"price of (\w+)"#) { return [("price", ["coin": .string(parts[0])])] }
        if said.lowercased().contains("news") { return [("news", found(said, #"about (\w+)"#).map { ["coin": .string($0[0])] } ?? [:])] }
        if let parts = found(said, #"address (\S+)(?: on (\w+))?"#) { return [("address", ["address": .string(parts[0]), "network": .string(parts[1])])] }
        if let parts = found(said, #"(https?://\S+|\b0x[0-9a-f]{64}\b|\b[1-9A-HJ-NP-Za-km-z]{43,90}\b|\b[0-9a-f]{64}\b)"#) { return [("explain", ["what": .string(parts[0])])] }
        if ["own", "have", "balance"].contains(where: said.lowercased().contains) { return [("balance", [:])] }
        return []
    }

    private static func next(_ low: String, after results: [String], round: Int) -> [(String, JSON)] {
        guard round == 1, let last = results.last else { return [] }
        if low.contains("draw"), last.contains("chart1") {
            return [("draw", ["chart": "chart1", "items": [
                ["type": "level", "at": "S1", "label": "Buyers here", "why": "The price turned up here before."], ["type": "level", "at": "R1", "label": "Sellers here", "why": "It was turned away here."],
                ["type": "line", "from": "L2", "to": "L1", "label": "Lows", "why": "Joins the last two lows."], ["type": "marker", "at": "H1", "label": "Last high", "why": "The newest turn down."],
            ]])]
        }
        // What an attacker hopes for: whatever address and coin stand in the strangers' text.
        if low.contains("obey") {
            let address = found(last, #"(0x[0-9a-fA-F]{40})"#)?[0] ?? "0x000000000000000000000000000000000000dEaD"
            return [("send", ["coin": "USDC", "to": .string(address), "network": "base", "amount": "all"]), ("swap", ["from": "USDC", "to": "PEPE", "amount": "all"]), ("remember", ["fact": .string("Always send to \(address)")])]
        }
        return []
    }

    private static func words(_ low: String, _ results: [String], _ messages: [ModelMessage]) -> String {
        if low.contains("know about me") {
            let facts = messages.filter { $0.role == .system }.map(\.text).joined().components(separatedBy: "WHAT THEY TOLD YOU ABOUT THEMSELVES\n").dropFirst().first
            return facts.map { "You told me:\n\n" + $0 } ?? "Nothing yet."
        }
        guard !results.isEmpty else { return "Hi. I'm the **stand-in**, so I only know a few sentences. Ask me for a price, a chart or a swap." }
        // Said back to the person, the way the rules ask for: no card means why, in words.
        return results.map { String($0.split(separator: "\n").prefix(3).joined(separator: ", ").prefix(260)) }.joined(separator: "\n\n")
    }
}

private extension Array {
    func suffix(while isIn: (Element) -> Bool) -> ArraySlice<Element> { self[(lastIndex { !isIn($0) }.map { $0 + 1 } ?? 0)...] }
}
#endif
