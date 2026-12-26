import SwiftUI

/// What the agent may do, what it remembers, and the ways to be rid of it.
struct AgentPanel: View {
    let agent: AgentModel
    @Bindable var settings: AgentSettings
    @State private var showsLimits = false
    @State private var showsFacts = false
    @State private var showsDelete = false
    @Environment(\.reveal) private var reveal

    private static let limits: [Decimal?] = [10, 100, 1000, nil]

    var body: some View {
        VStack(spacing: 12) {
            SwitchCard(
                title: "Agent", icon: .bot, note: settings.isAgreed ? AgentConsent.summary : "Off. Nothing is sent, and your chats stay on this phone.",
                isOn: Binding { settings.isAgreed } set: { agent.agree($0) }, id: "agent-on"
            )
            if settings.isAgreed {
                allowed.transition(.trade)
                Fold(title: "Limits", isOpen: $showsLimits, id: "agent-limits") { limits }.transition(.trade)
            }
            Fold(title: "What it remembers", isOpen: $showsFacts, id: "agent-facts") { facts }
            Fold(title: "Delete all chats", isOpen: $showsDelete, id: "agent-delete") { delete }
                // The last card of a long page. What it opens to was below the edge.
                .id("agent-delete")
                .task(id: showsDelete) {
                    // At once, and again when the card stands: while it grows nobody knows how far down its end will be.
                    for wait in [0, 450] where showsDelete {
                        guard (try? await Task.sleep(for: .milliseconds(wait))) != nil else { return }
                        withAnimation(Theme.spring) { reveal("agent-delete") }
                    }
                }
        }
    }

    private var allowed: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingLine(title: "Swaps", icon: .swap) { SettingToggle(title: "Swaps", isOn: $settings.values.allowsSwaps, id: "agent-swaps") }
            SettingLine(title: "Sends", icon: .send) { SettingToggle(title: "Sends", isOn: $settings.values.allowsSends, id: "agent-sends") }
            SettingNote(text: "It only gets them ready. Nothing moves until you approve it.")
        }
        .card()
    }

    private var limits: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Most per move")
                .geist(15)
                .foregroundStyle(Theme.dim)
            Segments(
                options: Self.limits, picked: $settings.values.mostPerMove, inset: EdgeInsets(top: 4, leading: 2, bottom: 4, trailing: 2),
                spoken: { $0.map { "\($0.wholeDollars) at most" } ?? "No limit" }, id: { "agent-most-\($0.map(\.description) ?? "none")" },
                label: { Text($0?.wholeDollars ?? String(localized: "No limit")) }
            )
            .padding(.horizontal, -4)
            HStack(spacing: 8) {
                Text("Send only to people I've paid")
                    .geist(17)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                SettingToggle(title: "Send only to people I've paid", isOn: $settings.values.onlyPaidBefore, id: "agent-paid-before")
            }
            .frame(minHeight: 52)
        }
    }

    @ViewBuilder private var facts: some View {
        if agent.facts.isEmpty {
            Text("Nothing yet. Tell it something like \u{201C}remember that I buy ETH on Fridays\u{201D}.")
                .settingText()
                .accessibilityIdentifier("agent-no-facts")
                .transition(.trade)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(agent.facts, id: \.self) { fact in
                    HStack(spacing: 12) {
                        Text(fact)
                            .geist(15)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("agent-fact")
                        CircleButton(title: "Forget: \(fact)", icon: .delete, fill: Theme.top, size: 36) { agent.forget(fact: fact) }
                            .accessibilityIdentifier("agent-forget")
                    }
                    .frame(minHeight: 44)
                    .transition(.trade)
                }
            }
            .transition(.trade)
        }
    }

    private var delete: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(agent.chats.isEmpty ? "There are no chats on this phone." : "They are only on this phone, so nobody can bring them back. What it remembers stays.")
                .settingText()
                .contentTransition(.opacity)
                .accessibilityIdentifier("agent-delete-note")
            if !agent.chats.isEmpty {
                Button(agent.chats.count == 1 ? "Delete 1 chat" : "Delete \(agent.chats.count) chats") { agent.deleteChats() }
                    .buttonStyle(FlatButtonStyle(fill: Theme.top, held: Theme.pressed, height: 48, radius: Theme.innerRadius, size: 17, weight: .medium, tint: Theme.down))
                    .accessibilityIdentifier("agent-delete-sure")
                    .transition(.trade)
            }
        }
    }
}

/// One thing that is on or off, with what that means under it. The words change with it.
struct SwitchCard: View {
    let title: LocalizedStringResource
    let icon: Icon.Name
    let note: LocalizedStringResource
    @Binding var isOn: Bool
    let id: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingLine(title: title, icon: icon) { SettingToggle(title: title, isOn: $isOn, id: id) }
            // One goes before the other comes. Both at once would show through each other.
            ZStack(alignment: .topLeading) { SettingNote(text: note).id(isOn).transition(.trade) }
        }
        .card()
        .animation(Theme.spring ?? Theme.fade, value: isOn)
    }
}

struct SettingToggle: View {
    let title: LocalizedStringResource
    @Binding var isOn: Bool
    let id: String

    var body: some View {
        Toggle(isOn: $isOn) { Text(title) }
            .labelsHidden()
            .tint(Theme.ink)
            .accessibilityIdentifier(id)
    }
}

/// Under the lines of a card, in line with them.
struct SettingNote: View {
    let text: LocalizedStringResource

    var body: some View {
        Text(text)
            .settingText()
            .padding(.horizontal, Theme.inset)
            .padding(.bottom, Theme.inset)
    }
}

extension View {
    func settingText() -> some View {
        geist(15)
            .foregroundStyle(Theme.dim)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private extension Decimal {
    var wholeDollars: String { formatted(.dollars.precision(.fractionLength(0))) }
}
