import Foundation

/// An amount being chosen. The amount is exact; the text is only how it looks in the field.
@MainActor
@Observable
final class AmountEntry {
    private(set) var amount: Decimal = 0
    private(set) var text = ""
    /// Why what was pasted last changed nothing.
    private(set) var unread: AmountText.Unread?
    private let decimals: Int
    /// The coin's symbol, which may stand beside a pasted number.
    private let unit: String

    init(decimals: Int, unit: String) {
        (self.decimals, self.unit) = (decimals, unit)
    }

    func type(_ raw: String) {
        // The field says its own text back when it is put right.
        guard raw != text else { return }
        let (clean, unread) = AmountText.type(raw, before: text, decimals: decimals, unit: unit)
        if unread != self.unread { self.unread = unread }
        guard clean != text else { return }
        text = clean
        amount = AmountText.value(clean)
    }

    /// Whole percents only. 100 is the exact balance, down to the last unit.
    func take(percent: Int, of balance: Decimal) {
        forgive()
        amount = Self.part(Decimal(percent) / 100, of: balance, decimals: decimals)
        text = AmountText.text(amount)
    }

    /// Something else was changed, so what was pasted is old news.
    func forgive() { if unread != nil { unread = nil } }

    /// A share of a balance: all of it is the balance itself, a part is rounded down to the coin's last unit. The agent's "half" or "all" comes to the same sum as the buttons here.
    nonisolated static func part(_ share: Decimal, of balance: Decimal, decimals: Int) -> Decimal {
        share >= 1 ? balance : (balance * share).rounded(decimals, .down)
    }

    func percent(of balance: Decimal) -> Int {
        guard balance > 0 else { return 0 }
        return min(100, max(0, Int((amount / balance * 100).asDouble.rounded(.down))))
    }
}
