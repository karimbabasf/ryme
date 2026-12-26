import CryptoKit
import Foundation
@testable import Ryme

/// Where a device's book of moves is, and the way there.
struct BookPlace {
    let server: URL, door: BookSync.Door
}

/// Ryme's book of moves in memory, as strict as server/supabase/functions/book: every request signed by the key the book is named by, every code once, and only what was written after
/// the cursor comes back. It can also be the server nobody should trust.
final class PretendBook: @unchecked Sendable {
    struct Shelf {
        var version = 0
        var records: [String: (version: Int, blob: String)] = [:]
        /// Slips a record in, as only the server itself could.
        mutating func write(_ id: String, _ blob: String) {
            version += 1
            records[id] = (version, blob)
        }
    }

    static let server = URL(string: "https://ryme.example/functions/v1")!
    var place: BookPlace { BookPlace(server: Self.server, door: door) }

    private let lock = NSRecursiveLock()
    private var shelves: [String: Shelf] = [:], asked: [URLRequest] = []
    private var codes = 0, used: Set<String> = []
    /// Writes a page of `since` may hold.
    var perPage = 100
    var isSilent = false
    /// Answers every request with this, when set.
    var refusal: (status: Int, word: String)?
    /// Holds every answer back until it opens.
    var gate: Gate?
    /// Records nobody can open, put in every page of `since`: a server that makes its answers as long as it likes.
    var padding = 0
    /// Changes a good answer on its way out.
    var bend: @Sendable (_ action: String, JSON) -> JSON = { $1 }

    /// The way there, as `BookSync.live` is one: an answer longer than it reads is no answer.
    var door: BookSync.Door {
        { most in
            HTTP { [self] request in
                let answer = try await answer(request)
                guard answer.0.count <= most else { throw HTTP.NoAnswer() }
                return answer
            }
        }
    }

    var requests: [URLRequest] { lock.withLock { asked } }
    var actions: [String] { requests.map { $0.url!.lastPathComponent } }
    var puts: Int { actions.filter { $0 == "put" }.count }
    var books: [String: Shelf] { lock.withLock { shelves } }
    /// The one book there is.
    var only: Shelf { books.values.first ?? Shelf() }
    func change(_ book: String? = nil, _ change: (inout Shelf) -> Void) { lock.withLock { change(&shelves[book ?? shelves.keys.first!, default: Shelf()]) } }

    private func answer(_ request: URLRequest) async throws -> (Data, Int) {
        lock.withLock { asked.append(request) }
        await gate?.wait()
        try Task.checkCancellation()
        return try lock.withLock {
            if isSilent { throw HTTP.NoAnswer() }
            func no(_ status: Int, _ word: String) -> (Data, Int) { ((["error": .string(word)] as JSON).data, status) }
            func yes(_ fields: [String: JSON]) -> (Data, Int) {
                codes += 1
                return (bend(action, fields.merging(["code": .string("code \(codes)")]) { $1 }.json).data, 200)
            }
            let action = request.url!.lastPathComponent
            if let refusal { return no(refusal.status, refusal.word) }
            if action == "code" { return yes([:]) }
            let body = request.httpBody!, given = try JSON(body), book = given["book"]!.text!, code = given["code"]!.text!
            let signed = Data("Ryme book request\n/book/\(action)\n\(Data(SHA256.hash(data: body)).hex)".utf8), key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(hex: book)!)
            guard let signature = request.value(forHTTPHeaderField: "X-Ryme-Signature").flatMap({ Data(base64Encoded: $0) }), key.isValidSignature(signature, for: signed) else { return no(401, "signature") }
            guard code.hasPrefix("code "), used.insert(code).inserted else { return no(401, "code") }
            if action == "put" {
                let records = given["records"]!.list!, ids = records.map { $0["id"]!.text! }
                guard (1...20).contains(records.count), Set(ids).count == ids.count, records.allSatisfy({ $0["blob"]!.text!.count <= 16_384 }) else { return no(400, "malformed") }
                var shelf = shelves[book] ?? Shelf()
                shelf.version += 1
                for one in records { shelf.records[one["id"]!.text!] = (shelf.version, one["blob"]!.text!) }
                shelves[book] = shelf
                return yes([:])
            }
            guard let text = given["cursor"]?.text, text.wholeMatch(of: /0|[1-9][0-9]{0,14}/) != nil, let cursor = Int(text) else { return no(400, "malformed") }
            guard let shelf = shelves[book] else { return yes(["records": [], "cursor": "0", "more": false]) }
            let from = cursor > shelf.version ? 0 : cursor
            let after = shelf.records.filter { $0.value.version > from }.sorted { ($0.value.version, $0.key) < ($1.value.version, $1.key) }
            let versions = Array(Set(after.map(\.value.version)).sorted().prefix(perPage)), more = after.contains { $0.value.version > versions.last! }
            let page = after.filter { versions.contains($0.value.version) }.map { ["id": .string($0.key), "blob": .string($0.value.blob)] as JSON }
            let junk = (0..<padding).map { ["id": .string(String(format: "00000000-0000-4000-8000-%012d", $0)), "blob": .string(String(repeating: "A", count: 16_384))] as JSON }
            return yes(["records": .array(page + junk), "cursor": .string(String(more ? versions.last! : shelf.version)), "more": .bool(more)])
        }
    }
}
