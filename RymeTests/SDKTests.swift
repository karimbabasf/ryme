import Foundation
import Testing
import WalletCore
@testable import Ryme

/// Our Swift beside what NEAR Intents' own packages made. tools/sdk-vectors.cjs wrote the file.
struct SDKTests {
    let vectors: JSON

    init() throws { vectors = try JSON(fixture("sdk-vectors")) }

    private func rows(_ name: String, _ count: Int) throws -> [JSON] {
        let rows = try #require(vectors[name]?.list)
        #expect(rows.count == count)
        return rows
    }

    private func text(_ row: JSON, _ name: String) throws -> String { try #require(row[name]?.text, "\(name)") }

    /// Every field of a quote changed and removed in turn: our check notices exactly the changes theirs does.
    @Test func aQuoteIsReadTheWayTheirSDKReadsIt() throws {
        let venue = try text(vectors, "venue")
        for row in try rows("quotes", 91) {
            let name = try text(row, "name"), response = try #require(row["response"])
            #expect(Quote.signedText(response) == row["text"]?.text, "\(name)")
            #expect(Quote.isSigned(response, by: venue) == row["verifies"]?.flag, "\(name)")
            #expect(!Quote.isSigned(response, by: Quote.signingKey))
        }
    }

    @Test func noncesAreTheSameBytes() throws {
        for row in try rows("nonces", 24) {
            let salt = try #require(Data(hex: text(row, "salt"))), random = try #require(Data(hex: text(row, "random")))
            let deadline = try #require(Date(iso: text(row, "deadline")))
            let nonce = Nonce(salt: salt, deadline: deadline, random: random)
            #expect(nonce.text == row["nonce"]?.text)
            let read = try #require(Nonce(nonce.text))
            #expect(read.salt == salt && read.deadline.milliseconds == deadline.milliseconds)
        }
    }

    /// The same fields with the same values. The order differs, and neither the contract nor 1Click minds.
    @Test func payloadsSayTheSameThing() throws {
        for row in try rows("payloads", 8) {
            let written = try text(row, "payload"), theirs = try JSON(Data(written.utf8))
            let intent = try #require(theirs["intents"]?.list?.first)
            guard case .object(let tokens)? = intent["tokens"], let (asset, amount) = tokens.first else { Issue.record("no tokens"); return }
            let transfer = Transfer(signer: try text(theirs, "signer_id"), receiver: try text(intent, "receiver_id"), asset: asset, units: try #require(amount.units))
            let nonce = try #require(Nonce(text(theirs, "nonce"))), deadline = try #require(Date(iso: text(theirs, "deadline")))
            let ours = transfer.payload(nonce: nonce, deadline: deadline)
            #expect(try JSON(Data(ours.utf8)) == theirs)
            #expect(SignedTransfer.hash(of: written) == row["hash"]?.text)
        }
    }

    /// Signed bytes and all, against @near-js/transactions.
    @Test func theNearDepositIsTheSameTransaction() throws {
        let key = WalletKey.sample
        for row in try rows("transactions", 8) {
            let waiting = NearDeposit.Waiting(
                plain: try #require(row["plain"]?.units), wrapped: try #require(row["wrapped"]?.units), needsRegistration: try #require(row["needsRegistration"]?.flag as Bool?)
            )
            let nonce = try #require(UInt64(text(row, "nonce"))), blockHash = try #require(Data(hex: text(row, "blockHash")))
            let signed = try key.sign(NearDeposit.transaction(waiting, account: key.accountId, nonce: nonce, blockHash: blockHash))
            #expect(signed.bytes.base64EncodedString() == row["signed"]?.text)
            #expect(signed.hash == row["hash"]?.text)
        }
    }

    /// m/44'/397'/0' worked out with nothing but node's own hashes.
    @Test func wordsOpenTheSameAccount() throws {
        for row in try rows("accounts", 24) {
            let words = try text(row, "words"), wallet = try #require(HDWallet(mnemonic: words, passphrase: ""))
            #expect(try WalletKey(wallet).accountId == row["account"]?.text)
        }
    }
}
