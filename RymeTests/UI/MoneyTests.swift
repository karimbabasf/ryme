import Foundation
import Testing
@testable import Ryme

struct MoneyTests {
    @Test @MainActor func maxIsTheExactBalance() {
        let balance = Decimal(string: "1.250400000000000001")!
        let entry = AmountEntry(decimals: 18, unit: "ETH")
        entry.take(percent: 100, of: balance)
        #expect(entry.amount == balance)
        #expect(entry.text == AmountText.text(balance))
        entry.take(percent: 33, of: balance)
        #expect(entry.amount == Decimal(string: "0.41263200000000000033")!.rounded(18, .down))
        #expect(entry.percent(of: balance) <= 33)
    }

    @Test func amountsRoundDown() {
        #expect(Decimal(string: "0.05263117")!.coins == "0.052631")
        #expect(Decimal(string: "1999.999")!.coins == "1,999.99")
        #expect(Decimal(string: "0.004")!.dollarsAndCents == "Under $0.01")
        #expect(Decimal(0).dollarsAndCents == "$0.00")
        #expect(Decimal(string: "0.00001234")!.dollars == "$0.00001234")
    }

    @Test func changesAlwaysCarryTheirSign() {
        #expect(Decimal(string: "0.0214")!.signedPercent == "+2.14%")
        #expect(Decimal(string: "-0.0163")!.signedPercent == "\u{2212}1.63%")
    }

    @Test func scannedCodesLoseTheirWrapping() {
        #expect(AddressText.clean("bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.1") == "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")
        #expect(AddressText.clean("ethereum:0x52908400098527886E0F7030069857D2E4169EE7@8453") == "0x52908400098527886E0F7030069857D2E4169EE7")
        #expect(AddressText.clean(" somebody.near\n") == "somebody.near")
        #expect(AddressText.grouped("0x52908400098527886E0F7030069857D2E4169EE7") == "0x52 9084 0009 8527 886E 0F70 3006 9857 D2E4 169E E7")
        #expect(AddressText.grouped("a.long.name.on.near") == "a.long.name.on.near")
    }
}
