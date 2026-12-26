import SwiftUI

/// The turns of one chat. A question that was just asked goes to the top, and the answer fills the page under it, so
/// nothing scrolls while somebody reads. "To the latest" goes to the end and stays with it until a finger lands.
struct Transcript: View {
    let chat: ChatThread
    let agent: AgentModel
    let wallet: WalletModel
    /// How much of a chat fits between the title and the message field, without the keyboard.
    let room: Double
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var reading = Reading()
    @State private var held: Held<Turn.ID>?

    /// The page all turns stand on, whatever is in sight of it.
    static let page = "turns"
    private static let top = 8.0, bottom = 16.0

    var body: some View {
        let last = chat.turns.last, page = max(0, room - Self.top - Self.bottom)
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(chat.turns) { turn in
                    let isLast = turn === last, fills = isLast && turn.id == chat.asked
                    TurnView(turn: turn, chat: chat, agent: agent, wallet: wallet, isLast: isLast, held: $held)
                        .onGeometryChange(for: Double.self) { $0.size.height } action: { if isLast { grew(to: $0, of: fills ? page : 0) } }
                        // The room for the answer is there from the start. It is blank, and the words take it.
                        .frame(minHeight: fills ? page : nil, alignment: .top)
                        .padding(.top, Self.top)
                        .padding(.bottom, isLast ? 0 : Talk.gap - Self.top)
                        .id(turn.id)
                }
            }
            .scrollTargetLayout()
            .padding(.horizontal, Theme.margin)
            .padding(.bottom, Self.bottom)
            .coordinateSpace(.named(Self.page))
        }
        .environment(\.reading, reading)
        .defaultScrollAnchor(.top, for: .alignment)
        // A chat that is opened to read opens at its end. Never one that is being written in: this anchor holds on to the
        // end while the words come, until a finger moves the page.
        .defaultScrollAnchor(chat.asked == nil ? .bottom : nil, for: .initialOffset)
        .scrollPosition($position)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .softTop()
        .holdMenu($held, trailing: true)
        .onScrollGeometryChange(for: Reading.Place.self) {
            Reading.Place(end: $0.contentSize.height - Self.bottom, seen: $0.visibleRect.maxY - $0.contentInsets.bottom)
        } action: { _, now in reading.place = now }
        .onScrollPhaseChange { _, phase in if phase == .tracking || phase == .interacting { reading.letGo() } }
        .onChange(of: chat.asked) { _, asked in
            reading.letGo()
            if let asked { withAnimation(Theme.spring) { position.scrollTo(id: asked, anchor: .top) } }
        }
        .onAppear {
            agent.reading = reading
            // Back from another tab: to the question that was asked last.
            if let asked = chat.asked { position.scrollTo(id: asked, anchor: .top) }
        }
        .overlay(alignment: .bottom) {
            ToTheLatest(reading: reading) {
                reading.follow()
                withAnimation(Theme.spring) { position.scrollTo(edge: .bottom) }
            }
        }
    }

    private func grew(to height: Double, of page: Double) {
        reading.blank = max(0, page - height)
        if reading.follows, reading.blank == 0 { withAnimation(Theme.spring) { position.scrollTo(edge: .bottom) } }
    }
}

/// Where somebody is in the chat. It keeps every number to itself and only says when the end went out of sight, so
/// neither a scroll nor a new line draws the page again.
@MainActor
@Observable
final class Reading {
    struct Place: Equatable {
        /// Where the turns end, with the room that is still blank.
        var end = 0.0
        /// The last line in sight.
        var seen = 0.0
    }

    private(set) var isBehind = false
    private(set) var follows = false
    @ObservationIgnored var place = Place() { didSet { look() } }
    @ObservationIgnored var blank = 0.0 { didSet { look() } }
    /// Where each card stands on the page. The button to the end keeps off them: every one has something to tap or to read.
    @ObservationIgnored var cards: [UUID: ClosedRange<Double>] = [:] { didSet { look() } }
    /// The strip over the message field that the button takes.
    static let strip = 48.0

    func follow() {
        follows = true
        look()
    }

    /// Any touch, and the page is the reader's again.
    func letGo() {
        guard follows else { return }
        follows = false
        look()
    }

    var seesTheEnd: Bool { place.end - blank - place.seen < 4 }

    private func look() {
        let strip = place.seen - Self.strip...place.seen
        let now = !follows && place.end - blank - place.seen > 40 && !cards.values.contains { $0.overlaps(strip) }
        if now != isBehind { isBehind = now }
    }
}

extension EnvironmentValues {
    @Entry var reading: Reading?
}

private struct ToTheLatest: View {
    let reading: Reading
    let action: () -> Void

    var body: some View {
        ZStack {
            if reading.isBehind {
                CircleButton(title: "To the latest", icon: .down, fill: Theme.ink, size: 36, tint: Theme.ground, action: action)
                    .padding(.bottom, 8)
                    .transition(.scale(scale: 0.96).combined(with: .opacity))
                    .accessibilityIdentifier("to-latest")
            }
        }
        .animation(Theme.spring, value: reading.isBehind)
    }
}
