import SwiftUI

/// Grows with the words. The one round button sends, and stops what is being written. The field is a plain one with
/// nothing over it, so a tap in the words puts the cursor there. Only the space around it is ours.
struct Composer: View {
    let agent: AgentModel
    @Bindable var draft: Draft
    @FocusState.Binding var isFocused: Bool

    static let height = 48.0

    var body: some View {
        HStack(alignment: .bottom, spacing: 4) {
            TextField("Ask anything", text: $draft.text, prompt: Text("Ask anything").foregroundStyle(Theme.dim), axis: .vertical)
                .talk()
                .lineLimit(1...6)
                .focused($isFocused)
                .padding(.vertical, 13)
                .accessibilityIdentifier("composer")
            SendButton(agent: agent, draft: draft) {
                send()
            }
        }
        .padding(.leading, 18)
        .background {
            RoundedRectangle(cornerRadius: Self.height / 2)
                .fill(Theme.panel)
                .onTapGesture { isFocused = true }
                .accessibilityHidden(true)
        }
    }

    /// The keyboard goes in this frame and the question comes in the next. In one frame UIKit's keyboard and the new turn
    /// made one long stall.
    private func send() {
        isFocused = false
        Task { @MainActor in
            await NextFrame.wait()
            agent.send()
        }
    }
}

private struct SendButton: View {
    let agent: AgentModel
    let draft: Draft
    let send: () -> Void

    var body: some View {
        let isWorking = agent.isWorking, canSend = !draft.isEmpty
        Button { if isWorking { agent.stop() } else { send() } } label: {
            ZStack {
                if isWorking {
                    RoundedRectangle(cornerRadius: 3).fill(Theme.ground).frame(width: 12, height: 12).transition(.scale(scale: 0.6).combined(with: .opacity))
                } else {
                    Icon(.up, size: 18).foregroundStyle(canSend ? Theme.ink : Theme.faint).transition(.scale(scale: 0.6).combined(with: .opacity))
                }
            }
            .frame(width: 36, height: 36)
            .background(isWorking ? Theme.ink : canSend ? Theme.accent : Theme.well, in: .circle)
            .padding(6)
            .contentShape(.circle)
        }
        .buttonStyle(PressStyle())
        .disabled(!canSend && !isWorking)
        .accessibilityLabel(isWorking ? "Stop" : "Send")
        .accessibilityIdentifier("chat-send")
        .animation(Theme.fade, value: canSend)
        .animation(Theme.fade, value: isWorking)
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.7), trigger: isWorking)
    }
}

/// In the place of the message field while a field on a card has the keyboard. The one for amounts has no way out of its own.
struct AmountBar: View {
    let editing: CardEditing
    let done: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            if let entry = editing.entry {
                ForEach([25, 50, 100], id: \.self) { share in
                    Button(share == 100 ? String(localized: "Max") : "\(share)%") { withAnimation(Theme.spring) { entry.take(percent: share, of: editing.balance) } }
                        .buttonStyle(FlatButtonStyle(fill: Theme.panel, held: Theme.pressed, height: 44, radius: Theme.innerRadius, size: 15, weight: .medium))
                        .accessibilityIdentifier(share == 100 ? "amount-max" : "amount-\(share)")
                }
                .disabled(editing.balance == 0)
            }
            Button("Done", action: done)
                .buttonStyle(FlatButtonStyle(fill: Theme.ink, held: Theme.ink, height: 44, radius: Theme.innerRadius, size: 15, weight: .medium, tint: Theme.ground))
                .accessibilityIdentifier("amount-done")
        }
        .frame(minHeight: Composer.height)
    }
}

/// Waits until the screen has taken the frame that is being made now. A display link fires only after that frame's commit.
@MainActor
private final class NextFrame: NSObject {
    private var done: CheckedContinuation<Void, Never>?

    static func wait() async {
        let frame = NextFrame()
        await withCheckedContinuation { done in
            frame.done = done
            CADisplayLink(target: frame, selector: #selector(tick)).add(to: .main, forMode: .common)
        }
    }

    @objc private func tick(_ link: CADisplayLink) {
        link.invalidate()
        done?.resume()
        done = nil
    }
}
