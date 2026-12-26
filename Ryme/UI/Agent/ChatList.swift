import SwiftUI

/// Every chat, newest first, pinned ones on top. Press and hold one to pin, rename or delete it.
struct ChatList: View {
    let agent: AgentModel
    @State private var search = ""
    @State private var renaming: ChatThread.ID?
    @State private var name = ""
    @State private var held: Held<ChatThread.ID>?
    @FocusState private var isNaming: Bool
    @FocusState private var isSearching: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                PageTitle(text: "Chats")
                CircleButton(title: "New chat", icon: .newChat, fill: Theme.top) {
                    agent.start()
                    agent.show(chats: false)
                }
                .accessibilityIdentifier("list-new-chat")
            }
            SearchField(text: $search, prompt: "Search", fill: Theme.top, id: "chat-search")
                .focused($isSearching)
            list
        }
        .padding(.horizontal, Theme.margin)
        .holdMenu($held)
        .overlay(alignment: .bottom) { undo }
        .animation(Theme.spring, value: order)
        .onChange(of: agent.showsChats) { _, now in if !now { (isSearching, isNaming, search, held) = (false, false, "", nil) } }
        .onChange(of: isNaming) { _, now in if !now { finishNaming() } }
        .sensoryFeedback(.impact(weight: .medium), trigger: agent.deleted?.id) { _, now in now != nil }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                let groups = groups
                ForEach(groups, id: \.name) { group in
                    Text(group.name)
                        .geist(15, .medium)
                        .foregroundStyle(Theme.dim)
                        // In line with the names under it and the sign in the search field.
                        .padding(.horizontal, 14)
                        .padding(.top, 20)
                        .padding(.bottom, 4)
                        .opacity(held == nil ? 1 : 0.35)
                        .transition(.cards)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(group.chats) { row($0) }
                }
                if groups.isEmpty {
                    Text(search.isEmpty ? "Your chats will be here." : "No chat with that in it.")
                        .geist(Talk.text)
                        .foregroundStyle(Theme.dim)
                        .padding(.horizontal, 14)
                        .padding(.top, 24)
                }
            }
            .padding(.bottom, 80)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
    }

    /// What the list moves for.
    private var order: [Place] { agent.chats.map { Place(id: $0.id, title: $0.title, date: $0.date, isPinned: $0.isPinned) } }

    private struct Place: Equatable {
        let id: ChatThread.ID, title: String, date: Date, isPinned: Bool
    }

    private func row(_ chat: ChatThread) -> some View {
        let isOpen = chat === agent.open
        return Group {
            if renaming == chat.id {
                TextField("Name", text: $name)
                    .focused($isNaming)
                    .submitLabel(.done)
                    .onSubmit { isNaming = false }
                    .accessibilityIdentifier("chat-name")
            } else {
                Button {
                    // The finger that held it has only just let go.
                    guard held == nil else { return }
                    agent.show(chat)
                    agent.show(chats: false)
                } label: {
                    Text(chat.title)
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityAddTraits(isOpen ? .isSelected : [])
                .accessibilityIdentifier("chat-row")
            }
        }
        .geist(Talk.text, isOpen ? .medium : .regular)
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .background(isOpen || renaming == chat.id || held?.id == chat.id ? Theme.top : Theme.panel, in: .rect(cornerRadius: 14))
        .holds(chat.id, in: $held) {
            [
                HoldAction(title: chat.isPinned ? "Unpin" : "Pin", icon: .pin) { agent.pin(chat) },
                HoldAction(title: "Rename", icon: .rename) { startNaming(chat) },
                HoldAction(title: "Delete", icon: .delete, isBad: true) { agent.delete(chat) },
            ]
        }
        .transition(.cards)
    }

    /// Instead of a question before: one tap brings it back.
    @ViewBuilder private var undo: some View {
        if let gone = agent.deleted {
            HStack {
                Text("Chat deleted").geist(15)
                Spacer()
                Button("Undo") { agent.bringBack() }
                    .geist(15, .semibold)
                    .foregroundStyle(Theme.accent)
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityIdentifier("undo-delete")
            }
            .foregroundStyle(Theme.ground)
            .padding(.horizontal, Theme.inset)
            .frame(minHeight: 52)
            .background(Theme.ink, in: .rect(cornerRadius: Theme.buttonRadius))
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
            .transition(.opacity.combined(with: .offset(y: 20)))
            .task(id: gone.id) {
                guard (try? await Task.sleep(for: .seconds(6))) != nil else { return }
                withAnimation(Theme.spring) { agent.letGo(gone) }
            }
        }
    }

    private var groups: [(name: String, chats: [ChatThread])] {
        let calendar = Calendar.current, found = agent.found(search).sorted { $0.date > $1.date }
        let pinned = found.filter(\.isPinned), rest = found.filter { !$0.isPinned }
        let today = rest.filter { calendar.isDateInToday($0.date) }, yesterday = rest.filter { calendar.isDateInYesterday($0.date) }
        let older = rest.filter { !calendar.isDateInToday($0.date) && !calendar.isDateInYesterday($0.date) }
        return [
            (String(localized: "Pinned"), pinned), (String(localized: "Today"), today), (String(localized: "Yesterday"), yesterday), (String(localized: "Earlier"), older),
        ].filter { !$0.1.isEmpty }
    }

    private func startNaming(_ chat: ChatThread) {
        name = chat.title
        renaming = chat.id
        // The field is there after this update, and can take the keyboard then.
        Task { isNaming = true }
    }

    private func finishNaming() {
        if let chat = agent.chats.first(where: { $0.id == renaming }) { agent.rename(chat, to: name) }
        renaming = nil
    }
}
