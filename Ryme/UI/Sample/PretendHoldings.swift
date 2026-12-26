#if DEBUG
import Foundation

extension Wallet {
    /// The live wallet, except that NEAR seems to say it holds what `-holds USDC=25,ETH=0.01` names. Prices, quotes,
    /// signatures and answers are all real, and no money can move, because on the chain the account is empty.
    static func launched(with arguments: [String] = CommandLine.arguments) -> Wallet {
        guard let list = arguments.firstIndex(of: "-holds").flatMap({ arguments.dropFirst($0 + 1).first }) else { return Wallet() }
        var held: [String: UInt128] = [:]
        for entry in list.split(separator: ",") {
            let pair = entry.split(separator: "=").map(String.init)
            guard pair.count == 2, let asset = CoinTable.coin(pair[0])?.received, let amount = Amount(pair[1], decimals: asset.decimals) else { continue }
            held[asset.id] = amount.units
        }
        return Wallet(Parts(ledger: Ledger(rpc: NearRPC(http: .pretending(held)))))
    }
}

private extension HTTP {
    static func pretending(_ held: [String: UInt128]) -> HTTP {
        HTTP { request in
            guard let body = request.httpBody.flatMap({ try? JSON($0) }), let asked = body["params"],
                  let arguments = asked["args_base64"]?.text.flatMap({ Data(base64Encoded: $0) }).flatMap({ try? JSON($0) }) else { return try await live.send(request) }
            let answer: JSON
            switch asked["method_name"]?.text {
            case "mt_tokens_for_owner": answer = .array(held.keys.sorted().map { ["token_id": .string($0)] })
            case "mt_batch_balance_of": answer = .array((arguments["token_ids"]?.list ?? []).map { .string(String(held[$0.text ?? ""] ?? 0)) })
            default: return try await live.send(request)
            }
            let bytes = JSON.array(answer.data.map { .number(String($0)) })
            return ((["jsonrpc": "2.0", "id": "1", "result": ["result": bytes]] as JSON).data, 200)
        }
    }
}
#endif
