import SwiftUI

/// The stops of the guide: once around the app, on the app itself. It ends on the seed phrase.
enum GuideStop: Int, CaseIterable {
    case receive, send, swap, swapping, pages, phrase

    var title: LocalizedStringResource {
        switch self {
        case .receive: "Receive"
        case .send: "Send"
        case .swap: "Swap"
        case .swapping: "How a swap works"
        case .pages: "Your other pages"
        case .phrase: "Your seed phrase"
        }
    }

    /// Nil for the other pages, which have a line each.
    var text: LocalizedStringResource? {
        switch self {
        case .receive: "Add coins to your wallet. Ryme gives you an address to send them to. Use only the network shown with it. Coins sent on another network are lost."
        case .send: "Send coins to a person or to another wallet. Check the address before you approve. A send can't be undone."
        case .swap: "Swap changes one coin into another. Open any coin in your list and tap Swap."
        case .swapping: "Enter how much you pay and pick the coin you get. Ryme shows the least you will receive and the fees. Check both before you approve."
        case .pages: nil
        case .phrase: "Your seed phrase is 12 words that open this wallet on any phone. Without it, a lost phone means lost money. Write it on paper and never share it. It is in Settings, under Backup."
        }
    }

    /// A circle around a round button and its name. Otherwise the ring has the corners of the part.
    private var isRound: Bool { self == .swap || self == .phrase }
    private var corner: Double {
        switch self {
        case .receive, .send: Theme.buttonRadius
        case .swapping: Theme.radius
        case .swap, .pages, .phrase: .infinity
        }
    }

    /// The ring stands 8 points off its part.
    func ring(around part: CGRect) -> GuideRing {
        let off = 8.0
        guard isRound else {
            let box = part.insetBy(dx: -off, dy: -off)
            return GuideRing(box: box, radius: min(corner + off, box.height / 2))
        }
        let radius = part.height / 2 + off
        return GuideRing(box: CGRect(x: part.midX - radius, y: part.midY - radius, width: radius * 2, height: radius * 2), radius: radius)
    }
}

struct GuideRing: Equatable {
    var box: CGRect
    var radius: Double

    /// What lies between the ring and the card.
    static let gap = 12.0

    /// The lower edge of the card. Over the tab bar, so that its buttons stay under the thumb from one stop to the next. Where the ring is in its way it goes
    /// down to the edge, or right above the ring. With no room anywhere it takes the larger side.
    static func cardBottom(ring: GuideRing?, height: Double, top: Double, bottom: Double, end: Double) -> Double {
        guard let box = ring?.box else { return bottom }
        func isFree(_ edge: Double) -> Bool { edge - height >= top && (edge - height >= box.maxY + gap || edge <= box.minY - gap) }
        let above = box.minY - gap
        return [bottom, end, above].first(where: isFree) ?? (above - top > end - box.maxY - gap ? above : end)
    }
}

/// Which stop the guide is at, and where the part it speaks about lies on the screen.
@MainActor
@Observable
final class Guide {
    private(set) var stop: GuideStop?
    private(set) var part: CGRect?
    @ObservationIgnored private var found: GuideStop?
    @ObservationIgnored private let defaults: UserDefaults
    private static let key = "guideDue"

    init(defaults: UserDefaults) { self.defaults = defaults }

    /// From the moment a wallet is made on this phone or brought to it until the guide was seen to its end or skipped, so one that was cut short comes again.
    var isDue: Bool {
        get { defaults.bool(forKey: Self.key) }
        set { if newValue { defaults.set(true, forKey: Self.key) } else { defaults.removeObject(forKey: Self.key) } }
    }

    func go(to next: GuideStop?) {
        if next == nil { (part, found) = (nil, nil) }
        withAnimation(Theme.spring ?? Theme.fade) { stop = next }
        guard let next else { return }
        // A part that is not on the page has no ring. The words are still true.
        Task {
            try? await Task.sleep(for: .milliseconds(800))
            if stop == next, found != next { withAnimation(Theme.fade) { part = nil } }
        }
    }

    fileprivate func see(_ frame: CGRect, of stop: GuideStop) {
        guard stop == self.stop else { return }
        found = stop
        part = frame
    }
}

extension EnvironmentValues {
    @Entry var guide: Guide?
}

extension View {
    /// Tells the guide where this is, while the guide speaks about it and at no other time.
    func guided(_ stop: GuideStop, isOn: Bool = true) -> some View { modifier(Guided(stop: stop, isOn: isOn)) }
}

private struct Guided: ViewModifier {
    let stop: GuideStop
    let isOn: Bool
    @Environment(\.guide) private var guide

    func body(content: Content) -> some View {
        let isWanted = isOn && guide?.stop == stop
        content.onGeometryChange(for: CGRect?.self) { isWanted ? $0.frame(in: .global) : nil } action: { frame in
            if let frame { guide?.see(frame, of: stop) }
        }
    }
}
