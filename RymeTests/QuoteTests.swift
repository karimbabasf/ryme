import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

extension QuoteRequest {
    /// The request a recorded quote was asked with.
    init(echo: JSON) throws {
        self.init(
            dry: try #require(echo["dry"]?.flag as Bool?), kind: try #require(Kind(rawValue: echo["swapType"]?.text ?? "")),
            origin: try #require(echo["originAsset"]?.text), destination: try #require(echo["destinationAsset"]?.text),
            units: try #require(echo["amount"]?.units), slippage: Int(try #require(echo["slippageTolerance"]?.double)),
            from: try #require(Place(rawValue: echo["depositType"]?.text ?? "")), recipient: try #require(echo["recipient"]?.text),
            to: try #require(Place(rawValue: echo["recipientType"]?.text ?? "")), refundTo: try #require(echo["refundTo"]?.text),
            needsMemo: echo["depositMode"] == "MEMO", deadline: try #require(echo["deadline"]?.text.flatMap(Date.init(iso:))),
            referral: echo["referral"]?.text.flatMap { $0.isEmpty ? nil : $0 }
        )
    }
}

extension JSON {
    /// The same JSON with the value at a path replaced, or taken out.
    func setting(_ path: [String], to value: JSON?) -> JSON {
        guard case .object(var fields) = self, let first = path.first else { return self }
        fields[first] = path.count == 1 ? value : (fields[first] ?? [:]).setting(Array(path.dropFirst()), to: value)
        return .object(fields)
    }
}

struct QuoteTests {
    let answer: JSON
    let request: QuoteRequest
    let now: Date

    /// A live quote 1Click signed on 2026-12-19 for an account nobody holds: 5 USDC to ETH.
    init() throws {
        answer = try JSON(fixture("quote-live"))
        request = try QuoteRequest(echo: #require(answer["quoteRequest"]))
        now = try #require(answer["timestamp"]?.text.flatMap(Date.init(iso:)))
    }

    @Test func aRealQuoteIsSignedByTheKeyInTheApp() throws {
        let quote = try Quote(answer, for: request, now: now)
        #expect(quote.unitsIn == 5_000_000)
        #expect(quote.minimumOut == answer["quote"]?["minAmountOut"]?.units)
        #expect(quote.address?.count == 64)
        #expect(try #require(Offer.loss([quote])) < 0.01)
        #expect(try JSON(Data(quote.receipt.utf8)) == answer)
    }

    @Test func realDryAndDepositQuotesVerifyToo() throws {
        for name in ["quote-dry", "quote-deposit"] {
            let answer = try JSON(fixture(name))
            let quote = try Quote(answer, for: QuoteRequest(echo: #require(answer["quoteRequest"])), now: now)
            #expect((quote.address == nil) == (name == "quote-dry"))
        }
    }

    /// The status endpoint sends the same quote with its keys in another order and nulls where fields were missing.
    @Test func theStatusEndpointsCopyCarriesTheSameSignature() throws {
        let copy = try #require(try JSON(fixture("status-waiting"))["quoteResponse"])
        #expect(copy["signature"] == answer["signature"])
        #expect(Quote.signedText(copy) == Quote.signedText(answer))
        #expect(Quote.isSigned(copy, by: Quote.signingKey))
    }

    /// The fixtures in 1Click's own SDK, signed by its staging key.
    @Test func theVendorsOwnVectorsVerify() throws {
        let key = "ed25519:5J5tkaxyPoR3Q9S8LXfo5bWnXK5Z2bctJ4mB9gENh7co"
        let vectors = try #require(try JSON(fixture("quote-vendor")).list)
        #expect(vectors.count == 2)
        for vector in vectors {
            #expect(Quote.isSigned(vector, by: key))
            #expect(!Quote.isSigned(vector, by: Quote.signingKey))
        }
    }

    // MARK: Refusals

    @Test(arguments: [
        ["quote", "depositAddress"], ["quote", "amountIn"], ["quote", "amountOut"], ["quote", "minAmountOut"], ["quote", "amountInUsd"],
        ["quote", "amountOutUsd"], ["quote", "deadline"], ["quote", "depositMemo"], ["quote", "withdrawFee"], ["quote", "timeEstimate"],
        ["quoteRequest", "recipient"], ["quoteRequest", "refundTo"], ["quoteRequest", "originAsset"], ["quoteRequest", "destinationAsset"],
        ["quoteRequest", "amount"], ["quoteRequest", "recipientType"], ["quoteRequest", "customRecipientMsg"], ["quoteRequest", "referral"], ["timestamp"],
    ]) func aSignedFieldChangedOnTheWayIsABadSignature(path: [String]) {
        #expect(throws: QuoteProblem.badSignature) { try Quote(answer.setting(path, to: "2"), for: request, now: now) }
    }

    @Test func noSignatureAndAForgedOneAreRefused() throws {
        #expect(throws: QuoteProblem.badSignature) { try Quote(answer.setting(["signature"], to: nil), for: request, now: now) }
        let stranger = Curve25519.Signing.PrivateKey()
        let forged = WalletKey.text(try stranger.signature(for: Data(Quote.signedText(answer).utf8)))
        #expect(throws: QuoteProblem.badSignature) { try Quote(answer.setting(["signature"], to: .string(forged)), for: request, now: now) }
    }

    /// 1Click signed these, but not for what this app asked.
    @Test func aQuoteForAnotherRequestIsRefusedByField() {
        func refused(_ field: String, _ change: (inout QuoteRequest) -> Void, line: Int = #line) {
            var asked = request
            change(&asked)
            #expect(throws: QuoteProblem.notWhatWasAsked(field), "\(field)") { try Quote(answer, for: asked, now: now) }
        }
        refused("recipient") { $0.recipient = String(repeating: "a", count: 64) }
        refused("refundTo") { $0.refundTo = String(repeating: "a", count: 64) }
        refused("originAsset") { $0.origin = "nep141:usdt.tether-token.near" }
        refused("destinationAsset") { $0.destination = "nep141:wrap.near" }
        refused("amount") { $0.units += 1 }
        refused("slippageTolerance") { $0.slippage = 10 }
        refused("recipientType") { $0.to = .destination }
        refused("depositType") { $0.from = .origin }
        refused("swapType") { $0.kind = .flexible }
        refused("deadline") { $0.deadline += 0.001 }
        refused("depositMode") { $0.needsMemo = true }
        refused("dry") { $0.dry = true }
    }

    /// A dry quote's signature covers no address, so an address pasted into one still verifies.
    @Test func aDryQuoteWithAnAddressPastedInIsRefused() throws {
        let dry = try JSON(fixture("quote-dry")).setting(["quote", "depositAddress"], to: .string(String(repeating: "e", count: 64)))
        #expect(Quote.isSigned(dry, by: Quote.signingKey))
        var asked = try QuoteRequest(echo: #require(dry["quoteRequest"]))
        asked.dry = false
        #expect(throws: QuoteProblem.notWhatWasAsked("dry")) { try Quote(dry, for: asked, now: now) }
    }

    @Test func aFeeToAStrangerIsRefusedAndOneToOneClickIsNot() throws {
        let stranger: JSON = [["recipient": "mallory.near", "fee": 250]]
        #expect(throws: QuoteProblem.strangeFee) { try Quote(answer.setting(["quoteRequest", "appFees"], to: stranger), for: request, now: now) }
        let house: JSON = [["recipient": "5880ad2b362620fadf759cbceb1cd5737ce8c6ed7fb8e9942881e6731f9247dd", "fee": 25]]
        #expect(throws: Never.self) { try Quote(answer.setting(["quoteRequest", "appFees"], to: house), for: request, now: now) }
    }

    /// 1Click keeps half, so Ryme's comes back as the 25 the app speaks of. Never more, also not on the day it stops keeping any, and never to anybody else.
    @Test func onlyRymesOwnFeeComesBackAndNeverMoreThanTheAppSays() throws {
        var asked = request
        asked.fee = Fee(account: "ryme.near")
        #expect(asked.body["appFees"] == [["recipient": "ryme.near", "fee": 50]])
        func share(_ fees: JSON?) throws -> Int { try Quote(answer.setting(["quoteRequest", "appFees"], to: fees), for: asked, now: now).share }
        #expect(try share([["recipient": "ryme.near", "fee": 25]]) == 25)
        #expect(try share([["recipient": "ryme.near", "fee": 10]]) == 10)
        #expect(try share([]) == 0)
        #expect(try share(nil) == 0)
        for bad: JSON in [
            [["recipient": "ryme.near", "fee": 26]], [["recipient": "ryme.near", "fee": 50]], [["recipient": "ryme.near", "fee": 25], ["recipient": "mallory.near", "fee": 1]],
            [["recipient": "ryme.near", "fee": 25], ["recipient": "ryme.near", "fee": 25]], [["recipient": "ryme.near"]],
            [["recipient": "ryme.near", "fee": -25]], [["recipient": "RYME.near", "fee": 25]],
        ] { #expect(throws: QuoteProblem.strangeFee) { try share(bad) } }
        // Nobody asked for one here.
        #expect(throws: QuoteProblem.strangeFee) {
            try Quote(answer.setting(["quoteRequest", "appFees"], to: [["recipient": "ryme.near", "fee": 25]]), for: request, now: now)
        }
    }

    @Test func anOldQuotePlayedBackIsRefused() {
        #expect(throws: QuoteProblem.notFresh) { try Quote(answer, for: request, now: now + 301) }
        #expect(throws: QuoteProblem.notFresh) { try Quote(answer, for: request, now: now - 301) }
    }

    @Test func aMinimumUnderWhatTheSlippageAllowsIsRefused() throws {
        let venue = SigningKey()
        let low = venue.sign(answer.setting(["quote", "minAmountOut"], to: "1"))
        #expect(throws: QuoteProblem.notWhatWasAsked("minAmountOut")) { try Quote(low, for: request, now: now, key: venue.publicKey) }
        let other = venue.sign(answer.setting(["quote", "amountIn"], to: "4999999"))
        #expect(throws: QuoteProblem.notWhatWasAsked("amountIn")) { try Quote(other, for: request, now: now, key: venue.publicKey) }
        let bare = venue.sign(answer.setting(["quote", "depositAddress"], to: nil))
        #expect(throws: QuoteProblem.missing("depositAddress")) { try Quote(bare, for: request, now: now, key: venue.publicKey) }
    }
}

/// A stand-in for 1Click's signing key.
struct SigningKey: Sendable {
    /// One of its own for each test. `tools/prove-book.sh` gives both apps the same, as they have the same 1Click.
    private let key = ProcessInfo.processInfo.environment["RYME_VENUE"].flatMap { Data(hex: $0) }.flatMap { try? Curve25519.Signing.PrivateKey(rawRepresentation: $0) } ?? Curve25519.Signing.PrivateKey()
    var publicKey: String { WalletKey.text(key.publicKey.rawRepresentation) }

    func sign(_ answer: JSON) -> JSON {
        let signature = try! key.signature(for: Data(Quote.signedText(answer).utf8))
        return answer.setting(["signature"], to: .string(WalletKey.text(signature)))
    }
}

struct TransferTests {
    let key = WalletKey.sample
    let salt = Data([0x25, 0x28, 0x12, 0xB3])
    let now = Date(timeIntervalSince1970: 1_797_665_415)
    let receiver = String(repeating: "5", count: 64)
    var transfer: Transfer { Transfer(signer: key.accountId, receiver: receiver, asset: "nep141:wrap.near", units: 5_000_000) }

    @Test func whatIsSignedIsOneTransferForThreeMinutes() throws {
        let signed = try transfer.signed(by: key, salt: salt, now: now)
        let body = try JSON(Data(signed.payload.utf8))
        #expect(body["signer_id"]?.text == key.accountId)
        #expect(body["verifying_contract"] == "intents.near")
        #expect(body["intents"] == [["intent": "transfer", "receiver_id": .string(receiver), "tokens": ["nep141:wrap.near": "5000000"]]])
        #expect(try #require(body["deadline"]?.text.flatMap(Date.init(iso:))).timeIntervalSince(now) == 180)
        let signature = try #require(Base58.decodeNoCheck(string: String(signed.signature.dropFirst(8))))
        let account = try Curve25519.Signing.PublicKey(rawRepresentation: #require(Data(hex: key.accountId)))
        #expect(account.isValidSignature(signature, for: Data(signed.payload.utf8)))
        #expect(signed.publicKey == key.publicKeyText)
    }

    /// The layout in near/intents: magic 5628f6c6, version 00, salt, date in nanoseconds little-endian, 15 random bytes.
    @Test func theNonceHasTheContractsLayout() throws {
        let nonce = Nonce(salt: salt, deadline: Date(timeIntervalSince1970: 1_797_665_595), random: Data(repeating: 7, count: 15))
        #expect(nonce.bytes.hex == "5628f6c600252812b3" + "008eea8e5597f218" + String(repeating: "07", count: 15))
        let read = try #require(Nonce(nonce.text))
        #expect(read == nonce && read.salt == salt && read.deadline == Date(timeIntervalSince1970: 1_797_665_595))
        #expect(Nonce(Data(repeating: 1, count: 32).base64EncodedString()) == nil)
        #expect(Nonce("") == nil)
    }

    @Test func everySignatureHasItsOwnNonce() throws {
        let made = try (0..<200).map { _ in try transfer.signed(by: key, salt: salt, now: now).nonce.text }
        #expect(Set(made).count == 200)
    }

    @Test func anotherWalletsKeyCannotSignForThisOne() throws {
        let stranger = try WalletKey.random()
        #expect(throws: TransferProblem.wrongSigner) { try transfer.signed(by: stranger, salt: salt, now: now) }
    }

    @Test func aPayloadThatSaysAnythingElseIsNotSigned() throws {
        let good = try transfer.signed(by: key, salt: salt, now: now)
        let body = try JSON(Data(good.payload.utf8))
        func refused(_ problem: TransferProblem, _ payload: String, _ what: String) {
            #expect(throws: problem, "\(what)") { try transfer.check(payload, salt: salt, now: now) }
        }
        func intent(_ change: [String: JSON]) -> String {
            let one: [String: JSON] = ["intent": "transfer", "receiver_id": .string(receiver), "tokens": ["nep141:wrap.near": "5000000"]]
            return body.setting(["intents"], to: .array([one.merging(change) { $1 }.json])).stableText
        }
        try transfer.check(good.payload, salt: salt, now: now)

        refused(.wrongReceiver, intent(["receiver_id": "mallory.near"]), "receiver")
        refused(.wrongAsset, intent(["tokens": ["nep141:usdt.tether-token.near": "5000000"]]), "asset")
        refused(.wrongAsset, intent(["tokens": ["nep141:wrap.near": "5000000", "nep141:usdt.tether-token.near": "1"]]), "second asset")
        refused(.wrongAmount, intent(["tokens": ["nep141:wrap.near": "5000001"]]), "amount")
        refused(.wrongAmount, intent(["tokens": ["nep141:wrap.near": 5_000_000]]), "amount as a number")
        refused(.stranger, intent(["memo": "x"]), "extra field in the transfer")
        refused(.notOneTransfer, intent(["intent": "ft_withdraw"]), "another action")
        refused(.wrongSigner, body.setting(["signer_id"], to: "mallory.near").stableText, "signer")
        refused(.wrongContract, body.setting(["verifying_contract"], to: "intents.far").stableText, "contract")
        refused(.stranger, body.setting(["extra"], to: 1).stableText, "extra field")
        refused(.notOneTransfer, body.setting(["intents"], to: []).stableText, "no action")
        let one = try #require(body["intents"]?.list?.first)
        refused(.notOneTransfer, body.setting(["intents"], to: [one, one]).stableText, "the same transfer twice")
        refused(.unreadable, good.payload.replacingOccurrences(of: "\"signer_id\"", with: "\"nonce\":\"x\",\"signer_id\""), "a key named twice")
        refused(.unreadable, "{", "not JSON")
    }

    @Test func aDeadlineOverThreeMinutesOrBehindUsIsNotSigned() throws {
        let nonce = try Nonce.fresh(salt: salt, deadline: now + 86_400)
        func check(_ seconds: TimeInterval) throws { try transfer.check(transfer.payload(nonce: nonce, deadline: now + seconds), salt: salt, now: now) }
        try check(180)
        #expect(throws: TransferProblem.deadline) { try check(180.001) }
        #expect(throws: TransferProblem.deadline) { try check(0) }
        #expect(throws: TransferProblem.deadline) { try check(-1) }
    }

    @Test func aNonceWithAnotherSaltOrAShorterLifeIsNotSigned() throws {
        let deadline = now + 180
        let stale = try Nonce.fresh(salt: Data([0xE1, 0x10, 0xF3, 0x17]), deadline: deadline + 60)
        #expect(throws: TransferProblem.wrongNonce) { try transfer.check(transfer.payload(nonce: stale, deadline: deadline), salt: salt, now: now) }
        let brief = try Nonce.fresh(salt: salt, deadline: deadline - 1)
        #expect(throws: TransferProblem.wrongNonce) { try transfer.check(transfer.payload(nonce: brief, deadline: deadline), salt: salt, now: now) }
    }
}
