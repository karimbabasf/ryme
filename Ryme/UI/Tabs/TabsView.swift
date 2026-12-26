import SwiftUI

/// The four pages and the bar that floats over them. Home stays alive under the others, so it is as it was left.
struct TabsView: View {
    @Bindable var model: WalletModel
    @State private var homeBar = 34.0
    @State private var width = 400.0
    /// How far the last swipe to the side went.
    @State private var swipe = 0.0

    /// A swap has its own button down there.
    private var isTyping: Bool { model.isTyping }
    private var showsBar: Bool { !isTyping && (model.tab != .wallet || model.swap == nil) }
    private static let fade = (0...12).map { step in
        let share = Double(step) / 12
        return Gradient.Stop(color: Theme.ground.opacity(share * share * (3 - 2 * share)), location: share)
    }
    private var isBesideChats: Bool { model.tab == .agent && model.agent.showsChats }
    private var room: Double { showsBar ? TabBar.room : 0 }

    var body: some View {
        ZStack(alignment: .bottom) {
            StageView(model: model, isShown: model.tab == .wallet)
                .safeAreaPadding(.bottom, model.swap == nil ? TabBar.room : 0)
                .opacity(model.tab == .wallet ? 1 : 0)
                .allowsHitTesting(model.tab == .wallet)
                .accessibilityHidden(model.tab != .wallet)
            Group {
                switch model.tab {
                case .wallet: EmptyView()
                case .activity: ActivityPage(model: model).safeAreaPadding(.bottom, room)
                case .agent: AgentPage(agent: model.agent, wallet: model, room: TabBar.room)
                case .points: PointsPage(model: model).safeAreaPadding(.bottom, room)
                }
            }
            // Rows dissolve on their way under the bar. Eased at both ends and solid only behind the bar, or it cuts them in a line.
            VStack(spacing: 0) {
                LinearGradient(stops: Self.fade, startPoint: .top, endPoint: .bottom)
                    .frame(height: 76)
                Theme.ground
                    .frame(height: 38)
                    .background(Theme.ground, ignoresSafeAreaEdges: .bottom)
            }
                // The chat ends above the bar by itself, and its text field must not fade.
                .opacity(showsBar && model.tab != .agent ? 1 : 0)
                .animation(Theme.fade, value: showsBar)
                .allowsHitTesting(false)
                .ignoresSafeArea(.keyboard, edges: .bottom)
            TabBar(tab: model.tab, hasNews: model.points.hasNews, pick: pick)
                .padding(.horizontal, Theme.margin)
                // As low as it can float: over the home indicator's strip, or off the edge of a phone without one.
                .padding(.bottom, homeBar > 0 ? -10 : 8)
                .offset(x: model.tab == .agent ? model.agent.shift(in: width) : 0, y: showsBar ? 0 : 140)
                .allowsHitTesting(!isBesideChats)
                .animation(Theme.spring, value: showsBar)
                .ignoresSafeArea(.keyboard, edges: .bottom)
                .accessibilityHidden(!showsBar || isBesideChats)
            GuideView(model: model)
        }
        // A swipe to the side goes to the page beside. What is under the finger comes first: a chart pans, a row slides, and the chat list opens to the right.
        .gesture(BackSwipe(isOn: !isTyping && model.swap == nil && model.stage == .list, bothWays: true) { swipe = $0 } onEnd: { if $0 { swiped(swipe) } })
        .onGeometryChange(for: CGFloat.self, of: \.safeAreaInsets.bottom) { if !isTyping { homeBar = $0 } }
        .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
        .task { await model.keepFresh() }
        .task { await model.keepMoves() }
        .task { await model.keepBook() }
        .task { await CubeScene.prepare() }
        .task(id: model.hasSnapshot) { await model.startGuideIfDue() }
    }

    private func swiped(_ side: Double) {
        let tabs = WalletModel.Tab.allCases
        guard let index = tabs.firstIndex(of: model.tab) else { return }
        // To the right on the agent is its list of chats.
        if model.tab == .agent, side > 0 || model.agent.showsChats { return }
        let next = index + (side < 0 ? 1 : -1)
        guard tabs.indices.contains(next) else { return }
        model.tab = tabs[next]
    }

    private func pick(_ tab: WalletModel.Tab) {
        // A second tap on the wallet closes the coin that is open.
        if tab == .wallet, model.tab == .wallet, model.stage != .list { return model.show(.list) }
        // At once, as everywhere on iPhone. Two pages that fade show through each other.
        model.tab = tab
    }
}
