/// What somebody who has said yes waits for right now. The button says it, so nobody waits for a face that is not asked for.
enum ApprovalTurn: Sendable {
    /// The last look and the price.
    case price
    /// The phone's own prompt is up.
    case face
    /// On its way out.
    case going

    /// Whoever is under a button that was pressed hears it, however deep the work is.
    @TaskLocal static var onTurn: (@MainActor @Sendable (ApprovalTurn) -> Void)?

    static func tell(_ turn: ApprovalTurn) async { await onTurn?(turn) }
}
