import SwiftUI

/// The whole app after unlock. One column whose parts grow, shrink and trade places: nothing is pushed.
struct StageView: View {
    @Bindable var model: WalletModel
    /// Under another tab Home holds still. A keyboard there would otherwise lay all of it out again, as it comes and goes.
    let isShown: Bool
    @Namespace private var space
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var homeInset = 0.0
    @State private var height = 900.0
    @State private var isTyping = false

    private var showsList: Bool { model.swap.map(\.isPicking) ?? true }
    private var balance: Decimal { model.swap.flatMap { model.coin($0.from)?.balance } ?? 0 }

    var body: some View {
        column
            .frame(maxHeight: .infinity, alignment: .top)
            .padding(.horizontal, Theme.margin)
            .ignoresSafeArea(.container, edges: .bottom)
            // A password sheet has a keyboard too, and the page behind it has to hold still.
            .ignoresSafeArea(isTyping ? [] : .keyboard, edges: .bottom)
            .onGeometryChange(for: EdgeInsets.self, of: \.safeAreaInsets) { if !isTyping, isShown { homeInset = $0.bottom } }
            .onGeometryChange(for: CGSize.self, of: \.size) { if !isTyping, isShown { height = $0.height } }
            .modifier(FadeOnChange(trigger: reduceMotion ? model.stage : .list))
            .overlay(alignment: .leading) { if model.stage != .list, model.swap?.tracked == nil { EdgeSwipe(model: model, action: back) } }
            .sensoryFeedback(.selection, trigger: model.backDrag > BackSwipe.enough) { _, now in now }
            .sensoryFeedback(.impact(weight: .light), trigger: model.stage) { _, new in new != .list }
            .task(id: model.swap?.ask(of: balance)) { await model.swap?.keepQuoted(balance: balance, service: model.service) }
            .onChange(of: model.outages.isEmpty) { _, isEmpty in if isEmpty { model.swap?.wake() } }
            .task(id: model.swap?.tracked?.id) {
                guard let swap = model.swap, let sent = swap.tracked else { return }
                await model.follow(sent) { swap.track($0) }
            }
    }

    private var column: some View {
        VStack(spacing: 0) {
            bar
                .zIndex(1)
            if let swap = model.swap, !swap.isPicking {
                SwapView(model: model, swap: swap, space: space, height: height, homeInset: homeInset, isTyping: $isTyping)
                    .offset(x: model.backDrag * 0.8)
                    .opacity(1 - min(model.backDrag, 300) / 600)
                    .transition(.asymmetric(insertion: .identity, removal: .quickFade))
            }
            if showsList {
                CoinList(model: model, space: space, bottomInset: homeInset, height: height)
                    .frame(maxHeight: .infinity)
                    .transition(.trade)
            }
        }
    }

    private var bar: some View {
        ZStack {
            if let swap = model.swap {
                PageBar(title: swap.isPicking ? "Swap into" : "Swap", isLeaving: !swap.isPicking, back: back)
                    .opacity(swap.tracked == nil ? 1 : 0)
                    .accessibilityHidden(swap.tracked != nil)
                    .transition(.trade)
            } else {
                HStack {
                    Lockup(isWorking: !model.hasSnapshot && !model.isStale)
                    Spacer()
                    CircleButton(title: "Settings", icon: .settings) { model.sheet = .settings }
                        .accessibilityIdentifier("home-settings")
                        .opens(.settings, radius: 20)
                        .guided(.phrase)
                }
                .transition(.trade)
            }
        }
        .frame(height: Theme.barHeight)
    }

    private func back() {
        isTyping = false
        if let swap = model.swap, swap.isPicking { swap.show(picker: false) } else { model.show(.list) }
    }
}

/// Stands in for the moving layout when Reduce Motion is on.
private struct FadeOnChange: ViewModifier {
    let trigger: WalletModel.Stage

    func body(content: Content) -> some View {
        content.keyframeAnimator(initialValue: 1.0, trigger: trigger) { view, opacity in
            view.opacity(opacity)
        } keyframes: { _ in
            MoveKeyframe(0)
            LinearKeyframe(1, duration: 0.2)
        }
    }
}

/// The swipe from the left edge every iPhone user tries first. The visible back buttons do the same.
private struct EdgeSwipe: View {
    let model: WalletModel
    let action: () -> Void

    var body: some View {
        Color.clear
            .frame(width: 20)
            .contentShape(.rect)
            .gesture(BackSwipe { model.backDrag = $0 } onEnd: { leaves in
                if leaves { action() }
                withAnimation(Theme.spring) { model.backDrag = 0 }
            })
            .accessibilityHidden(true)
            .ignoresSafeArea()
    }
}
