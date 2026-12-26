import Foundation

/// An exact number of a coin's smallest unit. Never a Double: NEAR has 24 decimals and a Double holds 16 digits.
struct Amount: Hashable, Sendable {
    let units: UInt128
    let decimals: Int

    static func zero(_ decimals: Int) -> Amount { Amount(units: 0, decimals: decimals) }

    var isZero: Bool { units == 0 }

    init(units: UInt128, decimals: Int) {
        self.units = units
        self.decimals = decimals
    }

    /// A plain decimal such as "1.25" or ".5". Digits past the coin's precision are cut, never rounded up, so what
    /// is signed is at most what was typed. Nil for anything else.
    init?(_ text: String, decimals: Int) {
        let parts = text.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard parts.count <= 2, UInt128.areDigits(parts.joined()) else { return nil }
        let fraction = parts.count == 2 ? String(parts[1].prefix(decimals)) : ""
        let digits = "0" + parts[0] + fraction + String(repeating: "0", count: decimals - fraction.count)
        guard let units = UInt128(digits) else { return nil }
        self.init(units: units, decimals: decimals)
    }

    /// The shortest exact decimal: 1500000 at 6 decimals is "1.5".
    var text: String {
        guard decimals > 0 else { return String(units) }
        let digits = String(units)
        let padded = String(repeating: "0", count: max(0, decimals + 1 - digits.count)) + digits
        let fraction = String(padded.suffix(decimals).reversed().drop { $0 == "0" }.reversed())
        return padded.dropLast(decimals) + (fraction.isEmpty ? "" : "." + fraction)
    }

    /// For prices and charts only.
    var value: Double { Double(units) / pow(10, Double(decimals)) }

    /// The same amount counted in another unit, cut down to a whole number of it. Nil when it does not fit.
    func rescaled(to decimals: Int) -> Amount? {
        let power = UInt128.powerOfTen(abs(decimals - self.decimals))
        guard let power else { return nil }
        if decimals <= self.decimals { return Amount(units: units / power, decimals: decimals) }
        let (units, overflow) = units.multipliedReportingOverflow(by: power)
        return overflow ? nil : Amount(units: units, decimals: decimals)
    }
}

/// Units as text, so no reader of the file can round them.
extension Amount: Codable {
    private enum Key: CodingKey { case units, decimals }

    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Key.self)
        guard let units = UInt128(digits: try fields.decode(String.self, forKey: .units)) else {
            throw DecodingError.dataCorruptedError(forKey: .units, in: fields, debugDescription: "not a whole number")
        }
        self.init(units: units, decimals: try fields.decode(Int.self, forKey: .decimals))
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Key.self)
        try fields.encode(String(units), forKey: .units)
        try fields.encode(decimals, forKey: .decimals)
    }
}

extension UInt128 {
    /// This times `share` over `whole`, cut to a whole unit. The product may be wider than 128 bits.
    func part(_ share: UInt128, of whole: UInt128) -> UInt128 {
        precondition(share <= whole && whole > 0)
        return whole.dividingFullWidth(multipliedFullWidth(by: share)).quotient
    }

    static func powerOfTen(_ exponent: Int) -> UInt128? {
        guard (0...38).contains(exponent) else { return nil }
        return (0..<exponent).reduce(1) { power, _ in power * 10 }
    }
}
