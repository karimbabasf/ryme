import Foundation
import Testing
@testable import Ryme

struct NetworkTests {
    /// The four addresses EIP-55 publishes.
    @Test func eip55() {
        for good in [
            "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
            "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
        ] {
            #expect(Network.eth.address(good) == good)
            #expect(Network.eth.address(good.lowercased()) == good.lowercased())
            #expect(Network.eth.address(good.replacingOccurrences(of: "a", with: "A")) == nil)
        }
        for bad in ["5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAedd", "0xg"] {
            #expect(Network.eth.address(bad) == nil)
        }
    }

    /// One address per network, most of them 1Click's own from today, so the deposit check is known to take what it sends.
    static let good: [(Network, String)] = [
        (.base, "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"), (.sol, "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu"),
        (.near, "7d76635fd72cf746499a75f690f55b61c7f4d8b0133ea6e68d38349790247109"), (.near, "root.near"), (.near, "a-b_c.d.near"),
        (.btc, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"), (.btc, "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"),
        (.btc, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"),
        (.btc, "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"),
        (.ltc, "LbP9x7rQ9bMSLpCmwbRAhTgjdCiBd6bckX"), (.doge, "DM3GzLVoMfJcMHJvvdyQnvLF94KAUtFpjU"),
        (.bch, "bitcoincash:qp5769dktq0u2zghs84nknwj7e7ha4q3qytweta99z"), (.bch, "qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a"),
        (.bch, "bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq"), (.zec, "t1QtW2PV1Upo17LX4bJYqJbXEWzrFqAWTmH"),
        (.tron, "TWCB54NKsrMmH9pGjis2imz1QkBw2x3iYM"), (.cardano, "addr1v8zj0hsjpggvqggnthqs8uvemme3ewjwftwrejuuh90a6esp5l3z9"),
        (.sui, "0xe2be6eab43d91ba7bb366013ff4fe12598ac7be91cb171437d1ee6be6e79843b"),
        (.aptos, "0x07c328f5f5dec89829c3e827597a8187bb79d3e5df1e407b09f8aa2507cc3804"),
        (.xrp, "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa"), (.ton, "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P"),
        (.stellar, "GDJ4JZXZELZD737NVFORH4PSSQDWFDZTKW3AIDKHYQG23ZXBPDGGQBJK"),
    ]

    @Test(arguments: good) func realAddressesPass(network: Network, address: String) {
        #expect(network.address("  \(address)\n") == address)
    }

    /// 1Click prices a send to a mistyped Dogecoin address as if it were fine, so this is the only check there is.
    @Test(arguments: good.filter { ![.base, .sol, .near, .sui, .aptos].contains($0.0) })
    func oneWrongCharacterIsCaught(network: Network, address: String) {
        let body = address.hasPrefix("bitcoincash:") ? 12 : address.hasPrefix("addr1") ? 5 : 1
        let right = Array(address)
        for index in body..<right.count {
            for swap in right[index].isUppercase ? "QPZ" : "qpz7" where swap != right[index] {
                var letters = right
                letters[index] = swap
                #expect(network.address(String(letters)) == nil, "\(String(letters))")
            }
        }
    }

    @Test(arguments: [
        (.sol, "So1111111111111111111111111111111111111111"), (.sol, "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"),
        (.near, "bob.testnet"), (.near, "Bob.near"), (.near, "bob"), (.near, "0xb9dbe955a7384befb90e42860b754a02102b7a00"), (.near, ".near"),
        (.btc, "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y"), (.btc, "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"),
        (.btc, "LbP9x7rQ9bMSLpCmwbRAhTgjdCiBd6bckX"), (.bch, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"),
        (.doge, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"), (.sui, "0xe2be6e"), (.eth, ""),
    ] as [(Network, String)]) func addressesOfOtherNetworksAreRefused(network: Network, address: String) {
        #expect(network.address(address) == nil)
    }

    /// wallet-core takes every one of these on the network beside it. Money sent there is lost, or anyone's.
    @Test(arguments: [
        (.btc, "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs"), (.btc, "bc1sw50qgdz25j"), (.btc, "bc1pfeessrawgf"),
        (.bch, "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu"), (.bch, "3CWFddi6m4ndiGyKqzYvsFYagqDLPVMTzC"),
        (.bch, "bitcoincash:zpm2qsznhks23z7629mms6s4cwef74vcwvrqekrq9w"),
        (.cardano, "stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw"),
        (.cardano, "addr1gx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer5pnz75xxcrzqf96k"),
        (.cardano, "Ae2tdPwUPEZ4YjgvykNpoFeYUxoyhNj2kg8KfKWN2FizsSpLUPv68MpTVDo"),
        (.zec, "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte"), (.aptos, "0x1"), (.aptos, "0x2"),
        (.sui, "7d76635fd72cf746499a75f690f55b61c7f4d8b0133ea6e68d38349790247109"),
        (.near, "0xe2be6eab43d91ba7bb366013ff4fe12598ac7be91cb171437d1ee6be6e79843b"),
        (.near, "7D76635FD72CF746499A75F690F55B61C7F4D8B0133EA6E68D38349790247109"),
        (.near, "NEAR8ySFFoCcoLdfiUkvbMxpBWLFp4cYbbbkgpyDSPYFyLqV3VSk9u"),
        (.eth, "0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED"), (.eth, "0x0000000000000000000000000000000000000000"),
        (.base, "0x000000000000000000000000000000000000dEaD"), (.sol, "11111111111111111111111111111111"), (.near, "intents.near"), (.xrp, "X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ"),
    ] as [(Network, String)]) func formsThatLoseMoneyAreRefused(network: Network, address: String) {
        #expect(network.address(address) == nil)
    }

    /// wallet-core reads text up to the first NUL and calls what it saw a good address.
    @Test(arguments: good) func nothingHidesBehindAGoodAddress(network: Network, address: String) {
        for tail in ["\0", "\0evil", " x", "\nx", "é", "?amount=1", "\u{202E}"] { #expect(network.address(address + tail) == nil, "\(tail.debugDescription)") }
    }

    @Test func capitalsInAQRCodeMeanTheSameAddress() {
        #expect(Network.btc.address("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4") == "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")
        #expect(Network.bch.address("BITCOINCASH:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A") == "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a")
        #expect(Network.bch.address("QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A") == "qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a")
        #expect(Network.bch.address("bitcoincash:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A") == nil)
    }

    @Test func aPastedAddressNarrowsTheNetworks() {
        #expect(Network.sendable(to: "0xb9Dbe955A7384beFB90E42860B754a02102B7a00") == [.eth, .base, .arb, .op, .pol, .avax, .bsc])
        #expect(Network.sendable(to: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq") == [.btc])
        #expect(Network.sendable(to: "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu") == [.sol])
        #expect(Network.sendable(to: "root.near") == [.near])
        #expect(Network.sendable(to: "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa").isEmpty)
        #expect(Network.sendable(to: "hello").isEmpty)
    }
}

struct CoinTableTests {
    @Test func theTableIsWhole() throws {
        #expect(CoinTable.all.count == 25)
        let ids = CoinTable.all.flatMap(\.assets).map(\.id)
        #expect(Set(ids).count == ids.count)
        for coin in CoinTable.all {
            #expect(Set(coin.receiveNetworks).count == coin.receiveNetworks.count)
            #expect(!coin.receiveNetworks.isEmpty)
            #expect((coin.market == nil) == ["USDC", "USDT"].contains(coin.symbol))
            // 1Click only ever credits what intents.near can hold.
            for asset in coin.assets {
                #expect(asset.id.hasPrefix("nep141:") || asset.id.hasPrefix("nep245:"))
                if let credits = asset.credits { #expect(coin.assets.contains { $0.id == credits && $0.decimals == asset.decimals }) }
            }
        }
    }

    @Test func stablecoinsOnBNBChainKeepTheirEighteenDecimals() throws {
        let usdc = try #require(CoinTable.coin("USDC"))
        #expect(usdc.asset(on: .bsc)?.decimals == 18)
        #expect(usdc.asset(on: .base)?.decimals == 6)
        #expect(usdc.decimals == 18)
    }

    @Test func coinsThatNeedAMemoCannotBeSent() throws {
        for symbol in ["XRP", "XLM"] { #expect(try #require(CoinTable.coin(symbol)).sendNetworks.isEmpty) }
        #expect(try #require(CoinTable.coin("USDT")).sendNetworks.contains(.ton))
        #expect(try #require(CoinTable.coin("GRAM")).sendNetworks == [.ton])
    }
}
