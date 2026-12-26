import SwiftUI

struct CoinIcon: View {
    let id: WalletCoin.ID
    let symbol: String
    let size: Double
    /// Set where the icon travels to another screen and grows or shrinks on the way.
    var space: Namespace.ID?

    init(coin: WalletCoin, size: Double = 36, space: Namespace.ID? = nil) {
        self.init(id: coin.id, symbol: coin.symbol, size: size)
        self.space = space
    }

    init(id: WalletCoin.ID, symbol: String = "", size: Double = 36) {
        self.id = id
        self.symbol = symbol
        self.size = size
    }

    private var file: String { "coin-\(id.lowercased())" }

    var body: some View {
        Group {
            if UIImage(named: file) != nil {
                Image(decorative: file).resizable()
            } else {
                Text(symbol.prefix(1))
                    .geist(size * 0.45, .semibold)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.well)
            }
        }
        // Round before it travels, or the circle waits at the far end and cuts it.
        .clipShape(.circle)
        .modifier(Travels(id: "icon-\(id)", space: space))
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

private struct Travels: ViewModifier {
    let id: String
    let space: Namespace.ID?

    func body(content: Content) -> some View {
        if let space { content.matchedGeometryEffect(id: id, in: space) } else { content }
    }
}

/// The network's own mark: the one its coin has, and Base's, which has no coin.
struct NetworkIcon: View {
    let network: WalletNetwork
    var size = 24.0

    var body: some View {
        if let image = UIImage(named: Self.file(network.id)) {
            Image(uiImage: image)
                .resizable()
                .frame(width: size, height: size)
                .background(Theme.top)
                .clipShape(.circle)
                .accessibilityHidden(true)
        }
    }

    static func file(_ id: String) -> String {
        switch id {
        case "base": "network-base"
        case "tron": "coin-trx"
        case "bsc": "coin-bnb"
        case "cardano": "coin-ada"
        case "aptos": "coin-apt"
        case "stellar": "coin-xlm"
        default: "coin-\(id)"
        }
    }
}
