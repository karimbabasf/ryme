import Foundation

/// JSON with two habits the money needs. A number keeps the text it was written in, because the quote signature
/// covers that text. An object that names a key twice is refused, because two readers could disagree about it.
enum JSON: Equatable, Sendable {
    case null
    case bool(Bool)
    case number(String)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    struct Malformed: Error {}

    init(_ data: Data) throws(Malformed) {
        var parser = Parser(bytes: Array(data))
        self = try parser.document()
    }

    subscript(_ key: String) -> JSON? {
        if case .object(let fields) = self { fields[key] } else { nil }
    }

    var text: String? {
        if case .string(let text) = self { text } else { nil }
    }

    var list: [JSON]? {
        if case .array(let items) = self { items } else { nil }
    }

    var flag: Bool? {
        if case .bool(let flag) = self { flag } else { nil }
    }

    /// A finite number, written as a number or as text.
    var double: Double? {
        switch self {
        case .number(let text), .string(let text): Double(text).flatMap { $0.isFinite ? $0 : nil }
        default: nil
        }
    }

    /// A whole number of base units, exactly. Anything else, a sign or an exponent included, is nil and never zero.
    var units: UInt128? {
        switch self {
        case .number(let text), .string(let text): UInt128(digits: text)
        default: nil
        }
    }

    /// What JavaScript calls empty: the signer drops these from an optional field, and so a quote may carry them unasked.
    var isEmpty: Bool {
        switch self {
        case .null: true
        case .bool(let flag): !flag
        case .number(let text): Double(text) == 0
        case .string(let text): text.isEmpty
        case .array(let items): items.isEmpty
        case .object: false
        }
    }

    /// The text json-stable-stringify writes: keys in order, no spaces, strings escaped as JavaScript escapes them.
    var stableText: String {
        switch self {
        case .null: "null"
        case .bool(let flag): flag ? "true" : "false"
        case .number(let text): text
        case .string(let text): Self.quoted(text)
        case .array(let items): "[" + items.map(\.stableText).joined(separator: ",") + "]"
        case .object(let fields):
            "{" + fields.sorted { $0.key.utf16.lexicographicallyPrecedes($1.key.utf16) }
                .map { Self.quoted($0.key) + ":" + $0.value.stableText }
                .joined(separator: ",") + "}"
        }
    }

    var data: Data { Data(stableText.utf8) }

    private static func quoted(_ text: String) -> String {
        var out = "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\u{8}": out += "\\b"
            case "\u{9}": out += "\\t"
            case "\u{A}": out += "\\n"
            case "\u{C}": out += "\\f"
            case "\u{D}": out += "\\r"
            case _ where scalar.value < 0x20: out += String(format: "\\u%04x", scalar.value)
            default: out.unicodeScalars.append(scalar)
            }
        }
        return out + "\""
    }
}

extension JSON: ExpressibleByStringLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral,
    ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral {
    init(stringLiteral value: String) { self = .string(value) }
    init(booleanLiteral value: Bool) { self = .bool(value) }
    init(integerLiteral value: Int) { self = .number(String(value)) }
    init(arrayLiteral elements: JSON...) { self = .array(elements) }
    init(dictionaryLiteral elements: (String, JSON)...) { self = .object(Dictionary(uniqueKeysWithValues: elements)) }
}

extension UInt128 {
    /// Plain decimal digits and nothing else.
    init?(digits: String) {
        guard Self.areDigits(digits) else { return nil }
        self.init(digits)
    }

    static func areDigits(_ text: String) -> Bool {
        !text.isEmpty && text.utf8.allSatisfy { (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0) }
    }
}

private struct Parser {
    let bytes: [UInt8]
    private var at = 0

    init(bytes: [UInt8]) { self.bytes = bytes }

    mutating func document() throws(JSON.Malformed) -> JSON {
        let value = try value(depth: 0)
        skipSpace()
        guard at == bytes.count else { throw JSON.Malformed() }
        return value
    }

    private var next: UInt8? { at < bytes.count ? bytes[at] : nil }

    private mutating func skipSpace() {
        while let byte = next, [0x20, 0x09, 0x0A, 0x0D].contains(byte) { at += 1 }
    }

    private mutating func take(_ text: String) throws(JSON.Malformed) {
        guard bytes[at...].starts(with: text.utf8) else { throw JSON.Malformed() }
        at += text.utf8.count
    }

    private mutating func value(depth: Int) throws(JSON.Malformed) -> JSON {
        guard depth < 64 else { throw JSON.Malformed() }
        skipSpace()
        switch next {
        case UInt8(ascii: "{"): return try object(depth: depth)
        case UInt8(ascii: "["): return try array(depth: depth)
        case UInt8(ascii: "\""): return .string(try string())
        case UInt8(ascii: "t"): try take("true"); return true
        case UInt8(ascii: "f"): try take("false"); return false
        case UInt8(ascii: "n"): try take("null"); return .null
        default: return .number(try number())
        }
    }

    private mutating func object(depth: Int) throws(JSON.Malformed) -> JSON {
        try take("{")
        var fields: [String: JSON] = [:]
        skipSpace()
        if next == UInt8(ascii: "}") { at += 1; return .object(fields) }
        while true {
            skipSpace()
            let key = try string()
            guard fields[key] == nil else { throw JSON.Malformed() }
            skipSpace()
            try take(":")
            fields[key] = try value(depth: depth + 1)
            skipSpace()
            if next == UInt8(ascii: "}") { at += 1; return .object(fields) }
            try take(",")
        }
    }

    private mutating func array(depth: Int) throws(JSON.Malformed) -> JSON {
        try take("[")
        var items: [JSON] = []
        skipSpace()
        if next == UInt8(ascii: "]") { at += 1; return .array(items) }
        while true {
            items.append(try value(depth: depth + 1))
            skipSpace()
            if next == UInt8(ascii: "]") { at += 1; return .array(items) }
            try take(",")
        }
    }

    private mutating func number() throws(JSON.Malformed) -> String {
        let start = at
        func digit(_ byte: UInt8?) -> Bool { byte.map { (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0) } ?? false }
        func digits() throws(JSON.Malformed) {
            guard digit(next) else { throw JSON.Malformed() }
            while digit(next) { at += 1 }
        }
        if next == UInt8(ascii: "-") { at += 1 }
        if next == UInt8(ascii: "0") { at += 1 } else { try digits() }
        if next == UInt8(ascii: ".") { at += 1; try digits() }
        if next == UInt8(ascii: "e") || next == UInt8(ascii: "E") {
            at += 1
            if next == UInt8(ascii: "+") || next == UInt8(ascii: "-") { at += 1 }
            try digits()
        }
        return String(decoding: bytes[start..<at], as: UTF8.self)
    }

    private mutating func string() throws(JSON.Malformed) -> String {
        try take("\"")
        var out: [UInt8] = []
        while let byte = next {
            at += 1
            switch byte {
            case UInt8(ascii: "\""):
                guard let text = String(validating: out, as: UTF8.self) else { throw JSON.Malformed() }
                return text
            case UInt8(ascii: "\\"):
                out += Array(String(try escape()).utf8)
            case 0..<0x20:
                throw JSON.Malformed()
            default:
                out.append(byte)
            }
        }
        throw JSON.Malformed()
    }

    private mutating func escape() throws(JSON.Malformed) -> Unicode.Scalar {
        guard let byte = next else { throw JSON.Malformed() }
        at += 1
        switch byte {
        case UInt8(ascii: "\""): return "\""
        case UInt8(ascii: "\\"): return "\\"
        case UInt8(ascii: "/"): return "/"
        case UInt8(ascii: "b"): return "\u{8}"
        case UInt8(ascii: "f"): return "\u{C}"
        case UInt8(ascii: "n"): return "\n"
        case UInt8(ascii: "r"): return "\r"
        case UInt8(ascii: "t"): return "\t"
        case UInt8(ascii: "u"):
            let high = try hex4()
            if let scalar = Unicode.Scalar(high) { return scalar }
            try take("\\u")
            let low = try hex4()
            guard (0xD800..<0xDC00).contains(high), (0xDC00..<0xE000).contains(low),
                  let scalar = Unicode.Scalar(0x10000 + (UInt32(high) - 0xD800) << 10 + (UInt32(low) - 0xDC00)) else { throw JSON.Malformed() }
            return scalar
        default: throw JSON.Malformed()
        }
    }

    private mutating func hex4() throws(JSON.Malformed) -> UInt16 {
        guard at + 4 <= bytes.count, let text = String(validating: bytes[at..<at + 4], as: UTF8.self),
              text.allSatisfy(\.isHexDigit), let value = UInt16(text, radix: 16) else { throw JSON.Malformed() }
        at += 4
        return value
    }
}
