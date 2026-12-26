import CryptoKit
import Foundation

/// Reads one locked answer while it comes in. It opens each piece in its place, gives out the words, puts the tool calls together, and knows
/// whether the end was the real one. Nothing that came in the open is ever believed, and not shown either.
struct AnswerReader {
    enum Problem: Error, Equatable {
        /// Something came in the open, or out of its place, or does not open.
        case broken
        /// It stopped before its end.
        case cut
        /// The model's machine itself says that it could not go on.
        case stopped
    }

    /// All that may be readable around a locked piece: what it takes to bill it.
    private static let around: Set = ["id", "object", "created", "model", "service_tier", "usage"]
    private static let kinds: [(name: String, kind: Sealed.Kind)] = [("encrypted_event", .event), ("encrypted_end", .end), ("encrypted_abort", .abort)]

    private var opener: Sealed.Opener, line = Data(), seen = SHA256(), isOver = false
    private var calls: [Int: (id: String, name: String, arguments: String)] = [:]
    /// What the answer is called at NEAR, from inside the lock.
    private(set) var id: String?

    init(_ question: Sealed.Question) { opener = Sealed.Opener(question) }

    /// The hash of every byte so far, for the receipt.
    var hash: String { Data(seen.finalize()).hex }

    /// The words that came with these bytes.
    mutating func take(_ bytes: Data) throws -> String {
        seen.update(data: bytes)
        line += bytes
        var words = ""
        while let end = line.firstIndex(of: 0x0A) {
            let row = line[..<end]
            line = Data(line[(end + 1)...])
            words += try read(row.last == 0x0D ? row.dropLast() : row)
        }
        // One piece of an answer is a few words. Whoever sends a line this long wants something else.
        guard line.count < 1_000_000 else { throw Problem.broken }
        return words
    }

    /// The tool calls, once the last byte is in and the end has proven that nothing is missing.
    mutating func finish() throws -> [ModelCall] {
        _ = try read(line)
        guard isOver else { throw Problem.cut }
        return try calls.sorted { $0.key < $1.key }.map { index, call in
            guard !call.name.isEmpty else { throw Problem.broken }
            return ModelCall(id: call.id.isEmpty ? "call_\(index)" : call.id, name: call.name, arguments: call.arguments)
        }
    }

    /// One line of the stream (Server-Sent Events): a comment, a field, or nothing.
    private mutating func read(_ row: Data) throws -> String {
        guard let text = String(validating: row, as: UTF8.self) else { throw Problem.broken }
        guard !text.isEmpty, !text.hasPrefix(":") else { return "" }
        let parts = text.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        var value = parts.count == 2 ? parts[1] : ""
        if value.first == " " { value = value.dropFirst() }
        guard parts[0] != "event" || value != "error" else { throw Problem.broken }
        guard parts[0] == "data" else { return "" }
        guard value != "[DONE]" else {
            guard isOver else { throw Problem.broken }
            return ""
        }

        guard !isOver, let outer = try? JSON(Data(value.utf8)), case .object(let fields) = outer, let (name, kind) = Self.kinds.first(where: { fields[$0.name] != nil }),
              Set(fields.keys).subtracting(Self.around) == [name], let locked = fields[name]?.text else { throw Problem.broken }
        guard let inner = try? JSON(try opener.open(locked, kind)), case .object = inner else { throw Problem.broken }
        let outerID = fields["id"].flatMap { $0 == .null ? nil : $0 }
        switch kind {
        case .event:
            if let own = inner["id"]?.text {
                guard !own.isEmpty, id ?? own == own else { throw Problem.broken }
                id = own
            }
            guard outerID == nil || outerID == inner["id"] else { throw Problem.broken }
            return try words(inner)
        case .end:
            guard inner == ["chunk_count": .number(String(opener.count))], outerID == nil || id == nil || outerID?.text == id else { throw Problem.broken }
            isOver = true
            return ""
        default: throw Problem.stopped
        }
    }

    private mutating func words(_ piece: JSON) throws -> String {
        if let trouble = piece["error"], trouble != .null { throw Problem.stopped }
        guard let delta = piece["choices"]?[0]?["delta"] else { return "" }
        for part in delta["tool_calls"]?.list ?? [] {
            guard let index = part["index"]?.whole ?? (calls.isEmpty ? 0 : nil), index < 64 else { throw Problem.broken }
            var call = calls[index] ?? ("", "", "")
            if let id = part["id"]?.text, !id.isEmpty { call.id = id }
            call.name += part.at("function.name")?.text ?? ""
            call.arguments += part.at("function.arguments")?.text ?? ""
            calls[index] = call
        }
        // Thinking comes under a name of its own and stays there.
        return delta["content"]?.text ?? ""
    }
}
