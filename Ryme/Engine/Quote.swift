import CryptoKit
import Foundation
import WalletCore

/// What is asked of 1Click, field for field.
struct QuoteRequest: Equatable, Sendable {
    enum Place: String, Sendable {
        case balance = "INTENTS"
        case origin = "ORIGIN_CHAIN"
        case destination = "DESTINATION_CHAIN"
    }

    enum Kind: String, Sendable {
        /// Exactly this much in. Every swap and send.
        case exact = "EXACT_INPUT"
        /// This much or more. A deposit, whose size is the sender's choice.
        case flexible = "FLEX_INPUT"
    }

    var dry: Bool
    var kind = Kind.exact
    var origin: String
    var destination: String
    var units: UInt128
    /// In hundredths of a percent.
    var slippage: Int
    var from = Place.balance
    var recipient: String
    var to = Place.balance
    /// The account a failed swap gives the money back to: always the wallet's own balance.
    var refundTo: String
    var needsMemo = false
    var deadline: Date
    /// Only a swap pays one.
    var fee: Fee?
    var referral: String? = Fee.name

    var body: [String: JSON] {
        var body: [String: JSON] = [
            "dry": .bool(dry), "swapType": .string(kind.rawValue), "slippageTolerance": .number(String(slippage)),
            "originAsset": .string(origin), "destinationAsset": .string(destination), "amount": .string(String(units)),
            "depositType": .string(from.rawValue), "refundTo": .string(refundTo), "refundType": .string(Place.balance.rawValue),
            "recipient": .string(recipient), "recipientType": .string(to.rawValue), "depositMode": needsMemo ? "MEMO" : "SIMPLE",
            "deadline": .string(deadline.iso),
        ]
        if let referral { body["referral"] = .string(referral) }
        if let fee { body["appFees"] = [["recipient": .string(fee.account), "fee": .number(String(fee.asked))]] }
        return body
    }
}

enum QuoteProblem: Error, Equatable {
    /// 1Click did not sign this, or it was changed after.
    case badSignature
    /// The quote was priced for something other than what was asked. Names the field.
    case notWhatWasAsked(String)
    /// It pays a fee to somebody this app does not know, or Ryme more than the app says it takes.
    case strangeFee
    /// Signed more than five minutes from this phone's time: an old quote played back, or a wrong clock.
    case notFresh
    /// The deposit address is not one on that network, or its memo is missing.
    case strangeAddress
    case missing(String)
}

/// A quote whose signature and echoed request were both checked. There is no other way to have one.
struct Quote: Equatable, Sendable {
    /// 1Click's signing key, as its own SDK ships it.
    static let signingKey = "ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc"
    /// The account 1Click's own fee goes to.
    private static let feeAccount = "5880ad2b362620fadf759cbceb1cd5737ce8c6ed7fb8e9942881e6731f9247dd"

    let request: QuoteRequest
    /// What Ryme takes of `unitsIn`, in hundredths of a percent, as 1Click said it back.
    let share: Int
    let unitsIn: UInt128
    let unitsOut: UInt128
    let minimumOut: UInt128
    /// Nil when 1Click has no price for that side.
    let dollarsIn: Double?
    let dollarsOut: Double?
    /// Where the money goes. Only a live quote has one.
    let address: String?
    let memo: String?
    let deadline: Date?
    let seconds: Int?
    /// 1Click's clock when it signed, which is the one to trust: a phone's clock can be set to anything.
    let signedAt: Date
    /// The whole signed answer. 1Click asks for it if there is ever a dispute.
    let receipt: String

    init(_ response: JSON, for request: QuoteRequest, now: Date, key: String = signingKey) throws(QuoteProblem) {
        guard Self.isSigned(response, by: key) else { throw .badSignature }
        guard let echo = response["quoteRequest"], let quote = response["quote"] else { throw .missing("quote") }
        let asked = request.body
        for (field, sent) in asked where field != "appFees" && echo[field] != sent { throw .notWhatWasAsked(field) }
        // Every other field the signature covers has to be empty, so nothing was added on the way there.
        for field in Self.signedOptions where asked[field] == nil && !(echo[field] ?? .null).isEmpty { throw .notWhatWasAsked(field) }
        // The fees are outside the signature. 1Click keeps half of what is asked, and the app says what Ryme takes, so the day it stops doing that no
        // swap may go through for more.
        var share = 0
        for fee in echo["appFees"]?.list ?? [] where fee["recipient"]?.text != Self.feeAccount {
            guard let ours = request.fee, fee["recipient"]?.text == ours.account, let part = fee["fee"]?.units, part <= UInt128(ours.share) else { throw .strangeFee }
            share += Int(part)
        }
        guard share <= request.fee?.share ?? 0 else { throw .strangeFee }
        self.share = share

        func units(_ field: String) throws(QuoteProblem) -> UInt128 {
            guard let value = quote[field]?.units else { throw .missing(field) }
            return value
        }
        unitsIn = try units("amountIn")
        unitsOut = try units("amountOut")
        minimumOut = try units("minAmountOut")
        guard unitsIn == request.units else { throw .notWhatWasAsked("amountIn") }
        // The minimum has to be the one the slippage allows, give or take the last unit.
        let promised = unitsOut.part(UInt128(10_000 - request.slippage), of: 10_000)
        guard minimumOut > 0, unitsOut >= minimumOut, minimumOut >= promised - min(promised, 1) else { throw .notWhatWasAsked("minAmountOut") }
        dollarsIn = quote["amountInUsd"]?.double.flatMap { $0 > 0 ? $0 : nil }
        dollarsOut = quote["amountOutUsd"]?.double.flatMap { $0 > 0 ? $0 : nil }
        address = quote["depositAddress"]?.text.flatMap { $0.isEmpty ? nil : $0 }
        memo = quote["depositMemo"]?.text.flatMap { $0.isEmpty ? nil : $0 }
        deadline = quote["deadline"]?.text.flatMap(Date.init(iso:))
        seconds = quote["timeEstimate"]?.double.flatMap { Int(exactly: $0.rounded(.up)) }
        guard let signedAt = response["timestamp"]?.text.flatMap(Date.init(iso:)) else { throw .missing("timestamp") }
        guard abs(signedAt.timeIntervalSince(now)) <= 300 else { throw .notFresh }
        guard request.dry || address != nil else { throw .missing("depositAddress") }
        self.signedAt = signedAt
        self.request = request
        receipt = response.stableText
    }

    // MARK: The signature

    private static let signedOptions = [
        "quoteWaitingTimeMs", "referral", "virtualChainRecipient", "virtualChainRefundRecipient", "customRecipientMsg",
    ]
    private static let signedRequest = [
        "dry", "swapType", "slippageTolerance", "originAsset", "depositType", "destinationAsset", "amount", "refundTo",
        "refundType", "recipient", "recipientType", "deadline",
    ]
    private static let signedAmounts = [
        "amountIn", "amountInFormatted", "amountInUsd", "minAmountIn", "amountOut", "amountOutFormatted", "amountOutUsd", "minAmountOut",
    ]
    private static let signedExecution = [
        "depositAddress", "depositMemo", "deadline", "timeWhenInactive", "timeEstimate", "refundFee", "withdrawFee",
    ]

    /// The text 1Click signs: the Base58 of a SHA-256 over these fields and no others. An optional field that is
    /// empty is left out, as the signer leaves it out. The quote's fields win where a name is in both.
    static func signedText(_ response: JSON) -> String {
        let request = response["quoteRequest"] ?? [:], quote = response["quote"] ?? [:]
        var fields: [String: JSON] = [:]
        for name in signedRequest { fields[name] = request[name] }
        for name in signedOptions where !(request[name] ?? .null).isEmpty { fields[name] = request[name] }
        for name in signedAmounts { fields[name] = quote[name] }
        if request["dry"]?.isEmpty ?? true {
            for name in signedExecution {
                let value = quote[name] ?? .null
                fields[name] = value.isEmpty ? nil : value
            }
        }
        fields["timestamp"] = response["timestamp"]
        return Base58.encodeNoCheck(data: Data(SHA256.hash(data: fields.json.data)))
    }

    static func isSigned(_ response: JSON, by key: String) -> Bool {
        func bytes(_ text: String) -> Data? { Base58.decodeNoCheck(string: text.hasPrefix("ed25519:") ? String(text.dropFirst(8)) : text) }
        guard let signature = response["signature"]?.text.flatMap(bytes), signature.count == 64,
              let key = bytes(key).flatMap({ try? Curve25519.Signing.PublicKey(rawRepresentation: $0) }) else { return false }
        return key.isValidSignature(signature, for: Data(signedText(response).utf8))
    }
}
