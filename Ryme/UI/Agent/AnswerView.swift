import SwiftUI

/// One question with its answer.
struct TurnView: View {
    let turn: Turn
    let chat: ChatThread
    let agent: AgentModel
    let wallet: WalletModel
    let isLast: Bool
    @Binding var held: Held<Turn.ID>?

    var body: some View {
        VStack(alignment: .leading, spacing: Talk.gap) {
            Text(turn.question)
                .talk()
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Theme.panel, in: .rect(cornerRadius: Theme.radius))
                .holds(turn.id, in: $held) {
                    let copy = HoldAction(title: "Copy", icon: .copy) { UIPasteboard.general.string = turn.question }
                    // What was approved stays in the chat, so there is no going back to before it.
                    return chat.canDrop(from: turn) && !agent.needsYes ? [copy, HoldAction(title: "Edit", icon: .rename) { agent.revise(turn) }] : [copy]
                }
                .modifier(Arrives(isNew: turn.id == chat.asked && turn.answer.isWorking, from: 24))
                .padding(.leading, 56)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .accessibilityIdentifier("my-message")
            AnswerView(answer: turn.answer, agent: agent, wallet: wallet, isLast: isLast)
                .id(ObjectIdentifier(turn.answer))
        }
    }
}

/// Its parts, in the order they came. A word changes only the paragraph it lands in.
struct AnswerView: View {
    let answer: Answer
    let agent: AgentModel
    let wallet: WalletModel
    let isLast: Bool
    @Environment(\.reading) private var reading

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(answer.parts) { part in
                switch part {
                case .steps(let steps): StepsLine(steps: steps)
                case .words(let words): WritingView(writing: words).accessibilityElement(children: .contain).accessibilityIdentifier("answer")
                case .card(let slot):
                    CardView(slot: slot, agent: agent, wallet: wallet, isLast: isLast)
                        // Measured behind the card and never around it: wrapped in this, a card that was replaced or paid kept its old button.
                        .background {
                            Color.clear
                                .onGeometryChange(for: ClosedRange<Double>.self) {
                                    let place = $0.frame(in: .named(Transcript.page))
                                    return place.minY...max(place.minY, place.maxY)
                                } action: { reading?.cards[slot.id] = $0 }
                                .onDisappear { reading?.cards[slot.id] = nil }
                        }
                        .id(slot.id)
                        .modifier(Arrives(isNew: answer.isWorking))
                }
            }
            if answer.isThinking { Thinking().transition(.opacity) }
            if let trouble = answer.trouble {
                Text(trouble.words)
                    .talk()
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("trouble")
            }
            if answer.state == .stopped {
                Text("You stopped this.")
                    .geist(Talk.small)
                    .foregroundStyle(Theme.dim)
            }
            if !answer.isWorking, isLast { AnswerButtons(answer: answer, agent: agent).transition(.opacity) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .animation(Theme.fade, value: answer.state)
        .animation(Theme.fade, value: answer.isThinking)
    }
}

private struct CardView: View {
    let slot: CardSlot
    let agent: AgentModel
    let wallet: WalletModel
    let isLast: Bool

    var body: some View {
        if let past = slot.past { PastMove(past: past, wallet: wallet) } else { live }
    }

    @ViewBuilder private var live: some View {
        switch slot.live {
        case .swap(let card): SwapCard(card: card, slot: slot, wallet: wallet, agent: agent, isLast: isLast)
        case .send(let card): SendCard(card: card, slot: slot, wallet: wallet, agent: agent, isLast: isLast)
        case .receive(let card): ReceiveCard(card: card, wallet: wallet, isLast: isLast)
        case .balance: BalanceCard(wallet: wallet)
        case .price(let card): PriceCard(card: card, wallet: wallet)
        case .chart(let chart): ChartCard(chart: chart, today: chart.ask.coin.flatMap(wallet.coin)?.dayChange)
        case .story(let story): StoryCard(story: story)
        case .address(let story): AccountCard(story: story)
        case .news(let items): NewsCard(items: items)
        }
    }
}

/// A card or a question comes up into its place. Its room is there at once, so nothing around it moves.
private struct Arrives: ViewModifier {
    let isNew: Bool
    var from = 12.0
    @State private var isHere = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .opacity(isHere || !isNew ? 1 : 0)
            .offset(y: isHere || !isNew || reduceMotion ? 0 : from)
            .onAppear {
                guard isNew else { return isHere = true }
                withAnimation(Theme.spring ?? Theme.fade) { isHere = true }
            }
    }
}

private struct AnswerButtons: View {
    let answer: Answer
    let agent: AgentModel
    @State private var copies = 0

    var body: some View {
        HStack(spacing: 0) {
            let source = answer.source
            if !source.isEmpty {
                small("Copy", copies > 0 ? .check : .copy) {
                    UIPasteboard.general.string = source
                    withAnimation(Theme.fade) { copies += 1 }
                }
            }
            if answer.canRetry, !agent.needsYes {
                small("Try again", .returned) { agent.retry() }
                    .accessibilityIdentifier("retry")
            }
        }
        .padding(.leading, -14)
        .padding(.vertical, -10)
        .sensoryFeedback(.success, trigger: copies)
    }

    private func small(_ title: LocalizedStringResource, _ icon: Icon.Name, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 16)
                .contentTransition(.opacity)
                .foregroundStyle(Theme.dim)
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(Text(title))
    }
}

private struct Thinking: View {
    var body: some View {
        HStack(spacing: 8) {
            Mark(size: 22, isWorking: true)
            Shimmer(text: String(localized: "Thinking"))
        }
        .frame(minHeight: 28)
        .accessibilityElement(children: .combine)
    }
}

/// What it did, in one line. The line says the step it is at, and opens to all of them.
private struct StepsLine: View {
    let steps: Steps
    @State private var isOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(Theme.spring ?? Theme.fade) { isOpen.toggle() } } label: {
                HStack(spacing: 8) {
                    if let current = steps.current {
                        Mark(size: 22, isWorking: true)
                        Shimmer(text: current.title).contentTransition(.opacity)
                    } else {
                        Text(steps.past)
                            .geist(Talk.small)
                            .lineLimit(1)
                            .foregroundStyle(Theme.dim)
                    }
                    Icon(.chevron, size: 14)
                        .foregroundStyle(Theme.dim)
                        .rotationEffect(.degrees(isOpen ? 180 : 0))
                }
                .frame(minHeight: 28)
                // 44 to the finger, 28 to the eye.
                .padding(.vertical, 8)
                .contentShape(.rect)
            }
            .buttonStyle(PressStyle(scale: 0.98))
            .padding(.vertical, -8)
            .accessibilityValue(isOpen ? "Open" : "Closed")
            .accessibilityIdentifier("steps-line")
            if isOpen {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(steps.all) { step in
                        HStack(spacing: 8) {
                            ZStack { if step.detail != nil || steps.hasEnded { Icon(step.hasMissed ? .close : .check, size: 13) } else { Spinner(size: 13) } }
                                .frame(width: 16)
                            Text(step.detail ?? step.title).geist(Talk.small)
                        }
                        .foregroundStyle(Theme.dim)
                        .accessibilityElement(children: .combine)
                    }
                }
                .transition(.opacity)
            }
        }
        .animation(Theme.fade, value: steps.isOver)
    }
}

/// Light that runs through words while it works.
private struct Shimmer: View {
    let text: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let words = Text(text).geist(Talk.small, .medium)
        TimelineView(.animation(paused: reduceMotion)) { context in
            let share = context.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6 * 1.8 - 0.4
            words
                .foregroundStyle(
                    LinearGradient(
                        stops: [.init(color: Theme.dim, location: share - 0.25), .init(color: Theme.ground.mix(with: Theme.dim, by: 0.35), location: share), .init(color: Theme.dim, location: share + 0.25)],
                        startPoint: .leading, endPoint: .trailing
                    )
                )
        }
    }
}

extension AgentTrouble {
    var words: String {
        switch self {
        case .offline: String(localized: "No answer came, because the network is not there. Try again in a moment.")
        case .busy: String(localized: "Too many people are asking right now. Try again in a moment.")
        case .dailyLimit(let until): String(localized: "That was the last answer for today. You can ask again \(until.formatted(.relative(presentation: .named))), from \(until.formatted(date: .omitted, time: .shortened)).")
        case .notPrivate: String(localized: "This phone could not make sure that nobody else can read along, so your message was not sent. Try again in a moment.")
        }
    }
}
