import Foundation
import Testing
@testable import Ryme

@Suite struct TonAddressTests {
    private let bounceable = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs", plain = "UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_p0p"

    /// USDT's contract is refused in both spellings.
    @Test func onePlaceHasOneSpelling() {
        #expect(Network.ton.place(bounceable) == Network.ton.place(plain) && Network.ton.address(plain) != nil)
        let usdt = Token(id: "x", symbol: "USDT", decimals: 6, blockchain: "ton", contract: bounceable, price: 1)
        #expect(throws: SpendProblem.tokenContract) { try Spend.receiver(.send(to: plain, on: .ton), tokens: [usdt], ownAddresses: []) }
        #expect(throws: SpendProblem.ownDepositAddress) { try Spend.receiver(.send(to: plain, on: .ton), tokens: [], ownAddresses: [Network.ton.place(bounceable)]) }
    }

    /// A memo in a payment code is never dropped in silence.
    @Test func aCodeWithAMemoSaysSo() {
        let bare = AddressText.read("ton://transfer/\(plain)?amount=1000000000"), asks = AddressText.read("ton://transfer/\(plain)?amount=1&text=memo%2012")
        #expect(bare.address == plain && !bare.hasMemo && bare.network == "ton")
        #expect(asks.address == plain && asks.hasMemo)
        #expect(!AddressText.read(plain).hasMemo)
    }
}
