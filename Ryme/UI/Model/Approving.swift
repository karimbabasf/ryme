import Foundation

/// The approval under way, and the way to call it off. It can be called off until the key has signed. After that the
/// move is real, and its activity comes back like any other.
@MainActor
@Observable
final class Approving {
    private(set) var isUnderWay = false
    private var task: Task<Result<WalletActivity, WalletProblem>, Never>?

    /// Nil when it was called off before anything was signed.
    func run(_ move: @escaping @MainActor () async throws(WalletProblem) -> WalletActivity) async -> Result<WalletActivity, WalletProblem>? {
        let mine = Task { () async -> Result<WalletActivity, WalletProblem> in
            do throws(WalletProblem) { return .success(try await move()) } catch { return .failure(error) }
        }
        task = mine
        isUnderWay = true
        let result = await mine.value
        if task == mine { (task, isUnderWay) = (nil, false) }
        if case .failure = result, mine.isCancelled { return nil }
        return result
    }

    func callOff() { task?.cancel() }
}
