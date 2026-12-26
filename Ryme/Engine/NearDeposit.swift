import Foundation
import WalletCore

/// Plain NEAR sent to the wallet's own address, and the one transaction that turns it into balance. One-time deposit
/// addresses do not take plain NEAR.
enum NearDeposit {
    static let wrapper = "wrap.near"
    static let asset = "nep141:wrap.near"
    /// Stays behind for fees. A deposit burns about 0.001 NEAR, but all 120 Tgas it may use are paid up front at 0.001 NEAR each
    /// or more (`min_gas_purchase_price`, read from the chain on 2026-12-20), and the rest comes back seconds later.
    static let reserve: UInt128 = 150_000_000_000_000_000_000_000
    /// What the gas costs up front. An address with less can sign nothing, also when all it brings in is wrapped already.
    static let upFront: UInt128 = 125_000_000_000_000_000_000_000
    /// Less than this is not worth a Face ID.
    static let smallest: UInt128 = 10_000_000_000_000_000_000_000
    /// What wrap.near asks once for keeping an account's balance.
    static let registration: UInt128 = 1_250_000_000_000_000_000_000
    /// What somebody has to send to an empty address for any of it to reach the balance, rounded up to say it simply.
    static let least = Amount("0.17", decimals: 24)!
    /// How many blocks NEAR will still take a transaction for.
    static let validBlocks: UInt64 = 86_400

    /// What sits on the wallet's own NEAR address.
    struct Waiting: Equatable, Sendable {
        /// To be wrapped now.
        let plain: UInt128
        /// Already wrapped: what an earlier attempt left behind, or wNEAR somebody sent here.
        let wrapped: UInt128
        let needsRegistration: Bool

        var amount: Amount { Amount(units: plain + wrapped, decimals: 24) }
    }

    /// Nil when there is nothing there worth bringing in.
    static func waiting(_ rpc: NearRPC, _ account: String) async throws -> Waiting? {
        guard let held = try await rpc.account(account), held.balance >= upFront else { return nil }
        let here = try await look(rpc, account, held.balance)
        return here.amount.units >= smallest ? here : nil
    }

    /// Whether this much is still there, so that it can't have been brought in. Fees somebody paid since don't count as gone.
    static func stillHolds(_ units: UInt128, _ rpc: NearRPC, _ account: String) async throws -> Bool {
        guard let held = try await rpc.account(account) else { return false }
        return try await look(rpc, account, held.balance).amount.units + smallest / 2 >= units
    }

    private static func look(_ rpc: NearRPC, _ account: String, _ balance: UInt128) async throws -> Waiting {
        async let wrappedAnswer = rpc.view(wrapper, "ft_balance_of", ["account_id": .string(account)])
        async let storageAnswer = rpc.view(wrapper, "storage_balance_of", ["account_id": .string(account)])
        guard let wrapped = try await wrappedAnswer.units else { throw NearRPC.Problem.unreadable }
        let needsRegistration = try await storageAnswer == .null
        let kept = reserve + (needsRegistration ? registration : 0)
        return Waiting(plain: balance > kept ? balance - kept : 0, wrapped: wrapped, needsRegistration: needsRegistration)
    }

    static func transaction(_ waiting: Waiting, account: String, nonce: UInt64, blockHash: Data) -> NEARSigningInput {
        func call(_ method: String, _ arguments: JSON, teragas: UInt64, deposit: UInt128) -> NEARAction {
            .with {
                $0.functionCall = .with {
                    $0.methodName = method
                    $0.args = arguments.data
                    $0.gas = teragas * 1_000_000_000_000
                    $0.deposit = withUnsafeBytes(of: deposit.littleEndian) { Data($0) }
                }
            }
        }
        return .with {
            $0.signerID = account
            $0.nonce = nonce
            $0.receiverID = wrapper
            $0.blockHash = blockHash
            if waiting.needsRegistration {
                $0.actions.append(call("storage_deposit", ["registration_only": true], teragas: 10, deposit: registration))
            }
            if waiting.plain > 0 {
                $0.actions.append(call("near_deposit", [:], teragas: 10, deposit: waiting.plain))
            }
            // An empty message credits the sender, which is this same account inside intents.near.
            $0.actions.append(call("ft_transfer_call", [
                "receiver_id": .string(Ledger.contract), "amount": .string(String(waiting.plain + waiting.wrapped)), "msg": "",
            ], teragas: 100, deposit: 1))
        }
    }

    /// What a finished transaction did. Nil while it is not final, which decides nothing.
    static func outcome(_ result: JSON, units: UInt128) -> Activity.State? {
        guard let status = result["status"] else { return nil }
        // All of it or none: NEAR undoes the wrap when a later step of the same transaction fails.
        if let failure = status["Failure"], failure != .null { return .returned }
        guard let value = status["SuccessValue"]?.text, let answer = Data(base64Encoded: value), let used = try? JSON(answer) else { return nil }
        // The last step says how much the balance took. Anything it gave back is still on the NEAR address.
        return used.units == units ? .done : .returned
    }
}
