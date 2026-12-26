import Foundation

extension Activity {
    /// What the device that made a move wrote about it, put together with what this device knows (docs/book-sync.md). Nil when nothing changes here: a move made here, which only
    /// this device writes, an older or the same word of its maker, or legs that are not the same move's.
    static func merged(_ mine: Activity?, with theirs: Activity) -> Activity? {
        var merged = theirs
        (merged.elsewhere, merged.inBook) = (true, nil)
        guard let mine else { return merged }
        guard mine.elsewhere == true, theirs.rev ?? 0 > mine.rev ?? 0, theirs.legs.count == mine.legs.count else { return nil }
        merged.legs = zip(mine.legs, theirs.legs).map { mine, theirs in
            var leg = mine.state.stays(beside: theirs.state) ? mine : theirs
            // Its maker never puts an end off, and here it may have been cut (`Wallet.bounded`).
            leg.deadline = min(mine.deadline, theirs.deadline)
            return leg
        }
        // Told is told, here or there, and the person has seen what either device showed.
        if mine.isUntold != true { merged.isUntold = nil }
        if mine.isWarned == true { merged.isWarned = true }
        if let seen = mine.seen, seen.weight >= merged.seen?.weight ?? 0 { merged.seen = seen }
        merged.settle()
        return merged
    }

    /// Whether whoever follows this move has something new to hear. What the book of moves counts for itself is none of it.
    func hasNews(since last: Activity) -> Bool {
        var same = self
        (same.rev, same.inBook) = (last.rev, last.inBook)
        return same != last
    }
}

private extension Activity.State {
    /// How far a leg has come. Every step goes up or stays: held and moving go back and forth, and count the same.
    var reached: Int {
        switch self {
        case .waiting, .checking: 0
        case .expired: 1
        case .short: 2
        case .moving, .held: 3
        case .done, .returned, .neverLeft: 4
        }
    }

    /// An end once either device saw one, never back from it, and otherwise the one further on. A tie goes to the device that made the move.
    func stays(beside theirs: Self) -> Bool { news == .over || reached > theirs.reached }
}

private extension Activity.News {
    var weight: Int {
        switch self {
        case .underWay: 1
        case .short, .held: 2
        case .over: 3
        }
    }
}
