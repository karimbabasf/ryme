import SwiftUI

/// Money on its way, on the first screen. It stays until it has landed and its owner has seen it, also when the app was
/// closed in between.
struct MovesList: View {
    let model: WalletModel

    var body: some View {
        VStack(spacing: Theme.gap) {
            ForEach(model.moves) { move in
                MoveCard(move: move, model: model)
                    .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 0.96)), removal: .quickFade))
            }
        }
        .sensoryFeedback(.success, trigger: model.moves.filter { $0.status == .done }.map(\.id)) { old, new in !Set(new).subtracting(old).isEmpty }
    }
}

private struct MoveCard: View {
    let move: WalletActivity
    let model: WalletModel
    @State private var drag = 0.0

    var body: some View {
        AsTimePasses(moment: move.wondersAt) { card }
    }

    @ViewBuilder private var card: some View {
        let steps = move.steps(model.lookUp)
        Button(action: open) {
            VStack(spacing: 14) {
                HStack(spacing: 14) {
                    glyph
                    VStack(alignment: .leading, spacing: 2) {
                        Text(move.name(model.lookUp))
                            .geist(17, .medium)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        Text(move.place(model.lookUp))
                            .geist(15)
                            .foregroundStyle(Theme.dim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .id("\(move.name(model.lookUp))\(move.place(model.lookUp))")
                    .transition(.trade)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.forward, size: 18)
                        .foregroundStyle(Theme.dim)
                }
                if !steps.isEmpty { StepBar(steps: steps) }
            }
            .padding(Theme.inset)
            .card()
            .geometryGroup()
            .contentShape(.rect(cornerRadius: Theme.radius))
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .opens(page, radius: Theme.radius)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Shows how far it is")
        .accessibilityIdentifier("move")
        .accessibilityAction(named: "Put away") { model.putAway(move) }
        .offset(x: drag)
        .opacity(1 - min(abs(drag), 320) / 400)
        .gesture(BackSwipe(bothWays: true) { drag = $0 } onEnd: { leaves in
            withAnimation(Theme.spring) { drag = leaves ? (drag < 0 ? -420 : 420) : 0 }
            guard leaves else { return }
            Task {
                try? await Task.sleep(for: .milliseconds(160))
                model.putAway(move)
            }
        })
        .sensoryFeedback(.selection, trigger: abs(drag) > BackSwipe.enough) { _, now in now }
    }

    @ViewBuilder private var glyph: some View {
        ZStack {
            Circle().fill(move.status == .done ? Theme.accent : Theme.top)
            Group {
                switch move.status {
                case .checking, .moving: Mark(size: 28, isWorking: true)
                case .done: Icon(.check, size: 20)
                case .refunded: Icon(.returned, size: 20)
                case .neverLeft: Icon(.stayed, size: 20)
                case .held, .short: Icon(.clock, size: 20)
                }
            }
            .transition(.sign)
            .zIndex(1)
        }
        .frame(width: 44, height: 44)
    }

    /// Too little came: the address and how much more are on the page that showed it.
    private var page: WalletModel.Sheet {
        if case .short = move.status, case .received(_, let coin) = move.kind { .receive(coin) } else { .move(move.id) }
    }

    private func open() { model.sheet = page }
}

/// How far a move has come: one piece for each step.
struct StepBar: View {
    let steps: [MoveStep]

    var body: some View {
        HStack(spacing: 6) {
            ForEach(steps.indices, id: \.self) { index in
                Capsule()
                    .fill(Color(hex: 0xDCDCE1))
                    .overlay(alignment: .leading) { Filling(state: steps[index].state) }
                    .clipShape(.capsule)
                    .frame(height: 5)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Black once it is behind, yellow and filling while it is now.
private struct Filling: View {
    let state: MoveStep.State
    @State private var share = 0.12
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            Capsule()
                .fill(state == .done ? Theme.ink : Theme.accent)
                .frame(width: geometry.size.width * (state == .later ? 0 : state == .done ? 1 : share))
        }
        // Slows down and never fills on its own, because only the network can finish a step.
        .onAppear { withAnimation(reduceMotion ? nil : Theme.wait) { share = 0.85 } }
    }
}

/// One move, followed until it ends.
struct MoveView: View {
    let model: WalletModel
    @State private var move: WalletActivity?
    @Environment(\.dismiss) private var dismiss

    init(model: WalletModel, id: String) {
        self.model = model
        _move = State(initialValue: model.move(id))
    }

    var body: some View {
        PageView(title: "", hidesBar: true, holdsStill: true) {
            if let move {
                OutcomePage(activity: move, find: model.lookUp)
                    .padding(.top, 120)
            }
        } footer: {
            Button("Back to wallet") { dismiss() }
                .buttonStyle(move?.status.isOver == true ? .primary : .secondary)
                .accessibilityIdentifier("move-done")
        }
        .task {
            guard let start = move else { return dismiss() }
            await model.follow(start) { next in withAnimation(Theme.spring) { move = next } }
        }
        .sensoryFeedback(trigger: move?.status) { _, status in status == .done ? .success : nil }
    }
}
