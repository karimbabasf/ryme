#if DEBUG
import Foundation

enum SampleStories {
    private static let ethereum = WalletNetwork(id: "eth", name: "Ethereum")
    private static let me = "0x52908400098527886E0F7030069857D2E4169EE7", uniswap = "0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af"
    private static let hash = "0x88df016429689c079f3b2f6ad39fa052532c56795b733da78a91ebe6a713944b"
    private static func page(_ path: String) -> URL? { URL(string: "https://etherscan.io/\(path)") }
    private static func dec(_ text: String) -> Decimal { Decimal(string: text)! }

    static let swap = ChainStory(
        network: ethereum, hash: hash, status: .done, date: .now.addingTimeInterval(-9 * 3600), sentence: "Swapped 1,200 USDC for 0.3502 ETH on Uniswap",
        changes: [
            .init(owner: me, ownerName: nil, symbol: "USDC", coin: "usdc", amount: -1200, worth: 1200),
            .init(owner: me, ownerName: nil, symbol: "ETH", coin: "eth", amount: dec("0.3502"), worth: dec("1195.07")),
            .init(owner: uniswap, ownerName: "Uniswap", symbol: "USDC", coin: "usdc", amount: 1200, worth: 1200),
            .init(owner: uniswap, ownerName: "Uniswap", symbol: "ETH", coin: "eth", amount: dec("-0.3502"), worth: dec("1195.07")),
        ],
        more: 2, fee: dec("0.00041"), feeSymbol: "ETH", feeWorth: dec("1.40"), method: "execute", contract: uniswap, page: page("tx/\(hash)"),
        unknowns: ["Nobody knows who owns the address."]
    )

    static let pending = ChainStory(
        network: ethereum, hash: hash, status: .pending, date: nil, sentence: "Sending 0.5 ETH to 0x66a9...A8Af",
        changes: [.init(owner: me, ownerName: nil, symbol: "ETH", coin: "eth", amount: dec("-0.5"), worth: dec("1706.28"))], page: page("tx/\(hash)"),
        unknowns: ["It is not in a block yet, so this can still change."]
    )

    static let failed = ChainStory(
        network: ethereum, hash: hash, status: .failed(reason: "The price moved more than the swap allowed."), date: .now.addingTimeInterval(-3 * 86_400),
        sentence: "Tried to swap 1,200 USDC for ETH on Uniswap", changes: [.init(owner: me, ownerName: nil, symbol: "ETH", coin: "eth", amount: dec("-0.00038"), worth: dec("1.30"))],
        fee: dec("0.00038"), feeSymbol: "ETH", feeWorth: dec("1.30"), method: "execute", contract: uniswap, page: page("tx/\(hash)")
    )

    static let address = AddressStory(
        network: ethereum, address: uniswap, name: nil,
        holdings: [
            .init(symbol: "ETH", coin: "eth", amount: dec("12.4"), worth: dec("42315.62")), .init(symbol: "USDC", coin: "usdc", amount: 8200, worth: 8200),
            .init(symbol: "LINK", coin: "link", amount: 310, worth: 5642), .init(symbol: "MOON", coin: nil, amount: 1_000_000, worth: nil),
        ],
        recent: [swap, pending], warnings: ["One coin in it has no price anywhere. Those are often bait."], page: page("address/\(uniswap)")
    )

    static let news: [NewsItem] = [
        .init(id: "1", title: "Bitcoin funds take in $412 million in a day, the most since October", source: "The Block", date: .now.addingTimeInterval(-2 * 3600), summary: "Eleven funds bought more than they sold. The biggest one took in half of it.", page: URL(string: "https://www.theblock.co/")!),
        .init(id: "2", title: "Ethereum's next upgrade has a date", source: "Decrypt", date: .now.addingTimeInterval(-5 * 3600), summary: "Developers agreed on March 4. Sends on the networks on top of it should get cheaper.", page: URL(string: "https://decrypt.co/")!),
        .init(id: "3", title: "A wallet app was cloned in three app stores", source: "Cointelegraph", date: .now.addingTimeInterval(-11 * 3600), summary: nil, page: URL(string: "https://cointelegraph.com/")!),
    ]
}
#endif
