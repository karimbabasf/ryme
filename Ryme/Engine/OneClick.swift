import Foundation

/// An asset as 1Click lists it.
struct Token: Equatable, Sendable {
    let id: String
    let symbol: String
    let decimals: Int
    let blockchain: String
    let contract: String?
    /// In dollars. Nil when 1Click has no price, which is never zero.
    let price: Double?
}

/// What 1Click last said about a quote's address.
struct SwapStatus: Equatable, Sendable {
    enum Stage: String, Sendable {
        case waiting = "PENDING_DEPOSIT"
        case seen = "KNOWN_DEPOSIT_TX"
        case short = "INCOMPLETE_DEPOSIT"
        case processing = "PROCESSING"
        case done = "SUCCESS"
        case refunded = "REFUNDED"
        case failed = "FAILED"
    }

    /// Nil for a word this app does not know, which decides nothing.
    let stage: Stage?
    var unitsOut: UInt128?
    var deposited: UInt128?
    var refunded: UInt128?
    /// The payment on the receiver's chain, by its hash there. `explorerUrl` beside it is always empty.
    var payout: String?
    /// Every payment in, transaction on NEAR and payment out, oldest first.
    var origins: [String] = []
    var settlements: [String] = []
    var payouts: [String] = []
    var updated: Date?
}

/// The 1Click API: prices, quotes, signed transfers and what became of them. No key and nothing about the person. Every quote says it comes from Ryme.
struct OneClick: Sendable {
    enum Problem: Error, Equatable {
        /// 1Click answered no. The words are theirs: data to show, never to act on.
        case refused(Int, String)
        case unreadable
    }

    var http: HTTP = .live
    var base = URL(string: "https://1click.chaindefuser.com/v0/")!
    var signingKey = Quote.signingKey
    var now: @Sendable () -> Date = { Date() }
    private var line: HTTP { http.named(.intents) }

    func tokens() async throws -> [Token] {
        let answer = try await HTTP.retrying { try await read(line.get(base.appending(path: "tokens"))) }
        guard let rows = answer.list else { throw Problem.unreadable }
        return rows.compactMap { row in
            guard let id = row["assetId"]?.text, let symbol = row["symbol"]?.text, let chain = row["blockchain"]?.text,
                  let decimals = row["decimals"]?.units, decimals <= 36 else { return nil }
            return Token(
                id: id, symbol: symbol, decimals: Int(decimals), blockchain: chain, contract: row["contractAddress"]?.text,
                price: row["price"]?.double.flatMap { $0 > 0 ? $0 : nil }
            )
        }
    }

    func quote(_ request: QuoteRequest) async throws -> Quote {
        let answer = try await read(line.post(base.appending(path: "quote"), request.body.json, timeout: 25))
        return try Quote(answer, for: request, now: now(), key: signingKey)
    }

    /// Hands over a signed transfer. After this is called nothing may be said to have failed without proof: an error
    /// here does not mean the transfer did not run.
    func submit(_ signed: SignedTransfer) async throws {
        let answer = try await read(line.post(
            base.appending(path: "submit-intent"), ["type": "swap_transfer", "signedData": signed.body], timeout: 30
        ))
        guard let hash = answer["intentHash"]?.text, !hash.isEmpty else { throw Problem.unreadable }
    }

    func status(of address: String, memo: String?) async throws -> SwapStatus {
        var items = [URLQueryItem(name: "depositAddress", value: address)]
        if let memo { items.append(URLQueryItem(name: "depositMemo", value: memo)) }
        let url = base.appending(path: "status").appending(queryItems: items)
        do {
            let answer = try await HTTP.retrying { try await read(line.get(url)) }
            guard let word = answer["status"]?.text else { throw Problem.unreadable }
            let details = answer["swapDetails"]
            /// They come as plain text or with a page beside them.
            func hashes(_ field: String) -> [String] {
                (details?[field]?.list ?? []).prefix(10).compactMap { $0["hash"]?.text ?? $0.text }.filter { !$0.isEmpty }
            }
            return SwapStatus(
                stage: SwapStatus.Stage(rawValue: word), unitsOut: details?["amountOut"]?.units,
                deposited: details?["depositedAmount"]?.units, refunded: details?["refundedAmount"]?.units,
                payout: details?["destinationChainTxHashes"]?.list?.first?["hash"]?.text.flatMap { $0.isEmpty ? nil : $0 },
                origins: hashes("originChainTxHashes"), settlements: hashes("nearTxHashes"), payouts: hashes("destinationChainTxHashes"),
                updated: answer["updatedAt"]?.text.flatMap(Date.init(iso:))
            )
        } catch Problem.refused(404, _) {
            return SwapStatus(stage: .waiting)
        }
    }

    /// Tells 1Click which payment is the deposit, so it need not find it by itself. It may say no, and nothing depends on it.
    func tell(_ hash: String, paidTo address: String, memo: String?) async throws {
        var body: [String: JSON] = ["txHash": .string(hash), "depositAddress": .string(address)]
        if let memo { body["memo"] = .string(memo) }
        _ = try await read(line.post(base.appending(path: "deposit/submit"), .object(body)))
    }

    /// What NEAR Intents' own explorer shows about a deposit address.
    static func page(_ address: String, memo: String?) -> URL? {
        let page = URL(string: "https://explorer.near-intents.org/transactions")?.appending(path: address)
        return memo.map { page?.appending(queryItems: [URLQueryItem(name: "depositMemo", value: $0)]) } ?? page
    }

    private func read(_ answer: (Data, Int)) throws -> JSON {
        let body = try? JSON(answer.0)
        switch answer.1 {
        case 200..<300:
            guard let body else { throw Problem.unreadable }
            return body
        case 429, 502, 503, 504: throw HTTP.NoAnswer(service: .intents)
        default:
            let words = body?["message"]?.text ?? body?["error"]?.text ?? "HTTP \(answer.1)"
            throw Problem.refused(answer.1, String(words.prefix(200)))
        }
    }
}
