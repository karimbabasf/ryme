import Foundation

/// What somebody pasted, read and never opened. A link only says which chain it is about: the hash or the address is
/// taken out of it, and everything that is asked afterwards goes to this app's own list of services.
struct ChainRef: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case transaction, address
        /// The one-time address NEAR Intents knows a swap by.
        case deposit
    }

    let kind: Kind
    let id: String
    /// The chains it can be on, the likely ones first.
    let chains: [Chain]

    /// Everything the text can mean, the best guess first. Empty when nothing in it looks like a hash or an address.
    static func find(in text: String, on chain: Chain? = nil) -> [ChainRef] {
        for word in words(of: text) {
            let found = link(word, on: chain) ?? bare(word, on: chain)
            if !found.isEmpty { return found }
        }
        return []
    }

    private static func words(of text: String) -> [String] {
        text.prefix(4000).split(whereSeparator: \.isWhitespace).prefix(400).map { String($0).trimmingCharacters(in: CharacterSet(charactersIn: "\"'`()<>[]{},;!?*")) }
            .map { $0.hasSuffix(".") || $0.hasSuffix(":") ? String($0.dropLast()) : $0 }.filter { $0.count > 5 && $0.count < 600 }
    }

    // MARK: Links

    /// Nil when it is not a link at all. An empty answer means a link with nothing to look up in it.
    private static func link(_ word: String, on wanted: Chain?) -> [ChainRef]? {
        let whole = word.contains("://") ? word : word.contains("/") ? "https://" + word : nil
        guard let whole, let parts = URLComponents(string: whole), let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = parts.host?.lowercased() else { return nil }
        // Base64 hashes of TON can have a slash of their own, so a word that is one whole hash is not a link.
        if !word.contains("://"), Chain.ton.hash(word) != nil { return nil }
        let site = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        let pieces = ([parts.percentEncodedPath, parts.percentEncodedFragment ?? ""] + (parts.queryItems ?? []).compactMap(\.value))
            .flatMap { $0.split(whereSeparator: { "/?&=#".contains($0) }) }.compactMap { String($0).removingPercentEncoding }
        if site == "explorer.near-intents.org" {
            return pieces.dropFirst().first { $0.wholeMatch(of: /[0-9A-Za-z_\-:.]{20,128}/) != nil }.map { [ChainRef(kind: .deposit, id: $0, chains: [.near])] } ?? []
        }
        let chain = sites[site] ?? (shared.contains(site) ? pieces.lazy.compactMap { paths[$0.lowercased()] }.first : nil) ?? wanted
        for piece in pieces {
            let found = bare(piece, on: chain)
            if !found.isEmpty { return found }
        }
        return []
    }

    /// The explorers people copy links from, by the one chain each shows.
    private static let sites: [String: Chain] = [
        "etherscan.io": .eth, "eth.blockscout.com": .eth, "ethplorer.io": .eth, "basescan.org": .base, "base.blockscout.com": .base,
        "arbiscan.io": .arb, "arbitrum.blockscout.com": .arb, "optimistic.etherscan.io": .op, "explorer.optimism.io": .op, "optimism.blockscout.com": .op,
        "polygonscan.com": .pol, "polygon.blockscout.com": .pol, "snowtrace.io": .avax, "snowscan.xyz": .avax, "subnets.avax.network": .avax,
        "explorer.avax.network": .avax, "bscscan.com": .bsc,
        "solscan.io": .sol, "explorer.solana.com": .sol, "solana.fm": .sol, "orbmarkets.io": .sol, "xray.helius.xyz": .sol,
        "nearblocks.io": .near, "explorer.near.org": .near, "pikespeak.ai": .near, "nearscan.io": .near,
        "mempool.space": .btc, "blockstream.info": .btc, "btcscan.org": .btc, "litecoinspace.org": .ltc, "dogechain.info": .doge,
        "mainnet.zcashexplorer.app": .zec, "zecblock.com": .zec, "zcashblockexplorer.com": .zec, "bchexplorer.cash": .bch, "explorer.bitcoinunlimited.info": .bch,
        "tronscan.org": .tron, "tronscan.io": .tron, "cardanoscan.io": .cardano, "cexplorer.io": .cardano, "adastat.net": .cardano,
        "suiscan.xyz": .sui, "suivision.xyz": .sui, "explorer.sui.io": .sui, "explorer.aptoslabs.com": .aptos, "aptoscan.com": .aptos,
        "livenet.xrpl.org": .xrp, "xrpscan.com": .xrp, "bithomp.com": .xrp, "tonviewer.com": .ton, "tonscan.org": .ton, "explorer.toncoin.org": .ton,
        "stellar.expert": .stellar, "stellarchain.io": .stellar, "app.hyperliquid.xyz": .hyperliquid, "hypurrscan.io": .hyperliquid, "hyperscan.com": .hyperliquid,
    ]

    /// Explorers of many chains, which name the chain in the path.
    private static let shared: Set = ["blockchair.com", "blockchain.com", "oklink.com", "live.blockcypher.com", "tokenview.io", "blockscan.com"]
    private static let paths: [String: Chain] = [
        "ethereum": .eth, "eth": .eth, "base": .base, "arbitrum": .arb, "arbitrum-one": .arb, "optimism": .op, "polygon": .pol, "matic": .pol,
        "avalanche": .avax, "avax": .avax, "avaxc": .avax, "bsc": .bsc, "bnb": .bsc, "solana": .sol, "sol": .sol, "bitcoin": .btc, "btc": .btc,
        "litecoin": .ltc, "ltc": .ltc, "dogecoin": .doge, "doge": .doge, "bitcoin-cash": .bch, "bch": .bch, "zcash": .zec, "zec": .zec,
        "tron": .tron, "trx": .tron, "cardano": .cardano, "ada": .cardano, "sui": .sui, "aptos": .aptos, "ripple": .xrp, "xrp": .xrp, "ton": .ton, "stellar": .stellar,
        "xlm": .stellar, "near": .near,
    ]

    // MARK: A hash or an address by itself

    private static let likely: [Chain] = [
        .eth, .base, .arb, .bsc, .pol, .op, .avax, .hyperliquid, .aptos, .sol, .btc, .tron, .near, .sui, .xrp, .ltc, .doge, .ton, .cardano, .bch, .zec, .stellar,
    ]

    private static func bare(_ word: String, on wanted: Chain?) -> [ChainRef] {
        let chains = wanted.map { [$0] } ?? likely
        var found: [ChainRef] = []
        // Each chain has one spelling of its own, so those that agree on it are asked together.
        for chain in chains {
            guard let id = chain.hash(word) else { continue }
            if let index = found.firstIndex(where: { $0.id == id }) { found[index] = ChainRef(kind: .transaction, id: id, chains: found[index].chains + [chain]) } else {
                found.append(ChainRef(kind: .transaction, id: id, chains: [chain]))
            }
        }
        let homes = chains.filter { isAddress(word, on: $0) && (wanted != nil || $0 != .hyperliquid) }
        if !homes.isEmpty { found.append(ChainRef(kind: .address, id: word, chains: homes)) }
        return found
    }

    static func isAddress(_ word: String, on chain: Chain) -> Bool {
        // The contract that holds everybody's money is no place to send to, and fine to ask about.
        if chain == .near, word == Ledger.contract { return true }
        return (chain.network ?? .eth).address(word) != nil
    }
}
