import Foundation

/// The little of X.509 that iOS keeps to itself: one element after the other, each with its length in front.
struct DER {
    struct Broken: Error {}

    struct Element {
        let tag: UInt8, body: Data
        /// With its tag and its length, which is what a signature covers.
        let whole: Data

        var date: Date? {
            let reader = DateFormatter()
            reader.locale = Locale(identifier: "en_US_POSIX")
            reader.timeZone = .gmt
            reader.dateFormat = tag == 0x17 ? "yyMMddHHmmss'Z'" : "yyyyMMddHHmmss'Z'"
            return reader.date(from: String(decoding: body, as: UTF8.self))
        }
    }

    private var rest: Data
    init(_ data: Data) { rest = Data(data) }

    /// What comes next, or nil at the end.
    var tag: UInt8? { rest.first }

    mutating func next(_ wanted: UInt8? = nil) throws -> Element {
        guard rest.count >= 2, let tag = rest.first, wanted == nil || tag == wanted else { throw Broken() }
        let bytes = [UInt8](rest.prefix(6))
        var length = Int(bytes[1]), head = 2
        if length & 0x80 != 0 {
            let count = length & 0x7F
            guard (1...4).contains(count), bytes.count >= 2 + count else { throw Broken() }
            length = bytes[2..<2 + count].reduce(0) { $0 << 8 | Int($1) }
            head += count
        }
        guard rest.count >= head + length else { throw Broken() }
        let whole = Data(rest.prefix(head + length))
        rest = Data(rest.dropFirst(head + length))
        return Element(tag: tag, body: Data(whole.dropFirst(head)), whole: whole)
    }

    /// The certificates in a text with BEGIN and END lines, or nil when one of them can't be read.
    static func certificates(in pem: String) -> [Data]? {
        let parts = pem.components(separatedBy: "-----BEGIN CERTIFICATE-----").dropFirst().map { part in
            part.components(separatedBy: "-----END CERTIFICATE-----").first.flatMap { Data(base64Encoded: $0.filter { !$0.isWhitespace }) }
        }
        return parts.contains(nil) ? nil : parts.compactMap(\.self)
    }
}
