import SwiftUI

/// What gets somebody past a problem. The button under the words asks for exactly this, or it sends people around in circles.
enum WayOn: Equatable {
    case newPrice, biggerAmount, smallerAmount, otherAddress, seeActivity, tryAgain
    case wait(until: Date)

    var title: String {
        switch self {
        case .newPrice: String(localized: "Get a new price")
        case .biggerAmount: String(localized: "Try a bigger amount")
        case .smallerAmount: String(localized: "Try a smaller amount")
        case .otherAddress: String(localized: "Check the address")
        case .seeActivity: String(localized: "See activity")
        case .tryAgain: String(localized: "Try again")
        case .wait(let until): String(localized: "Wait until \(until.formatted(date: .omitted, time: .shortened))")
        }
    }

    /// Something has to be typed first, and a tap on the same thing again would bring the same answer.
    var needsEdit: Bool { [.biggerAmount, .smallerAmount, .otherAddress].contains(self) }
}

extension WalletProblem {
    /// No `default`, so a new problem doesn't build before somebody has thought about its button.
    var wayOn: WayOn {
        switch self {
        case .quoteExpired, .noPrice, .priceMoved: .newPrice
        case .stillChecking(let until): .wait(until: until)
        case .tooCostly, .belowMinimum: .biggerAmount
        case .notEnough: .smallerAmount
        case .badAddress, .ownAddress, .coinAddress, .cannotSendThere: .otherAddress
        case .alreadySent, .lastMayHaveGone: .seeActivity
        case .offline, .noNetwork, .silent, .faceIDRefused, .wrongPassword, .waitToTry, .easyPassword, .unknownWord, .wordsDoNotMatch, .wordsOfAnother, .needsFace,
             .paused, .notTrusted, .wrongClock, .keyTrouble, .notSaved: .tryAgain
        }
    }
}

/// The one button under a problem. Off while the way on is somewhere else on the page, or not there yet.
struct WayOnButton: View {
    let problem: WalletProblem
    /// They were sent to Activity from here and came back.
    var hasLooked = false
    /// Back to the form, on a page that has none of its own.
    var edit: (() -> Void)?
    let again: () -> Void
    let seeActivity: () -> Void
    @State private var hasWaited = false

    var body: some View {
        let way = problem.wayOn, isWaiting = if case .wait = way { !hasWaited } else { false }
        let isAgain = hasWaited || (way == .seeActivity && hasLooked)
        let title = isAgain ? WayOn.tryAgain.title : way.title
        Button {
            if isAgain { again() } else if way == .seeActivity { seeActivity() } else if way.needsEdit { edit?() } else { again() }
        } label: {
            Text(title).id(title).transition(.trade)
        }
        .buttonStyle(.primary)
        .disabled(isWaiting || (way.needsEdit && edit == nil))
        .task(id: problem) {
            hasWaited = false
            guard case .wait(let until) = way, (try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))) != nil else { return }
            withAnimation(Theme.fade) { hasWaited = true }
        }
    }
}
