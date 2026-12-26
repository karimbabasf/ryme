import SwiftUI

/// The chat, with the list of chats under its left side. A pull to the right shows the list, and follows the finger.
struct AgentPage: View {
    let agent: AgentModel
    let wallet: WalletModel
    /// What the tab bar takes at the bottom.
    let room: Double
    @State private var width = 400.0

    private var listWidth: Double { AgentModel.listWidth(in: width) }
    private var shift: Double { agent.shift(in: width) }
    private var share: Double { shift / listWidth }
    /// Round corners as soon as the page is off the edge.
    private var corner: Double { Theme.sheetRadius * min(1, share * 5) }

    var body: some View {
        ZStack(alignment: .leading) {
            Theme.panel.ignoresSafeArea()
            ChatList(agent: agent)
                .frame(width: listWidth)
                .offset(x: (share - 1) * 60)
                .accessibilityHidden(!agent.showsChats)
            OpenChat(agent: agent, wallet: wallet, room: room)
                .background {
                    Theme.ground
                        .clipShape(.rect(cornerRadius: corner))
                        .ignoresSafeArea()
                }
                // What scrolls away ends at the title, and not behind the clock.
                .overlay {
                    GeometryReader { page in
                        Theme.ground
                            .clipShape(.rect(topLeadingRadius: corner, topTrailingRadius: corner))
                            .frame(height: page.safeAreaInsets.top)
                            .offset(y: -page.safeAreaInsets.top)
                    }
                    .allowsHitTesting(false)
                }
                .overlay {
                    if agent.showsChats {
                        Color.clear
                            .contentShape(.rect)
                            .onTapGesture { agent.show(chats: false) }
                            .accessibilityAddTraits(.isButton)
                            .accessibilityLabel("Back to the chat")
                            .accessibilityIdentifier("chats-away")
                    }
                }
                .offset(x: shift)
        }
        .gesture(BackSwipe(bothWays: true) { agent.pull = $0 } onEnd: { leaves in
            // To the left with the list closed is the next page, as on the others.
            if leaves, agent.pull < 0, !agent.showsChats, !wallet.isTyping {
                agent.show(chats: false)
                return wallet.tab = .activity
            }
            agent.show(chats: leaves ? agent.pull > 0 : agent.showsChats)
        })
        .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
        .sensoryFeedback(.impact(weight: .light), trigger: agent.showsChats)
        .task { agent.warmUp() }
    }
}

/// The title, the words, and the field under them.
private struct OpenChat: View {
    let agent: AgentModel
    let wallet: WalletModel
    let room: Double
    /// The height of the page without the keyboard, and the strip of the home indicator.
    @State private var height = 700.0
    @State private var strip = 34.0
    /// The message field on one line. Taller with larger text.
    @State private var field = Composer.height
    @FocusState private var isFocused: Bool

    private static let over = 6.0

    var body: some View {
        // Reads the keyboard's height where it is laid out, so the field moves in the keyboard's own animation and
        // has none of its own. It rests over the tab bar, and over the keyboard once that is taller.
        GeometryReader { page in
            let under = max(8, strip + room + 4 - page.safeAreaInsets.bottom)
            // Views of their own: what a `GeometryReader` reads in its closure, it does not watch.
            // In a stack, or the title and the field belong to what is in here, and leave with it as a second copy.
            ZStack { ChatWords(agent: agent, wallet: wallet, room: height - Theme.barHeight - field - Self.over - room - 4) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .safeAreaInset(edge: .top, spacing: 0) { ChatBar(agent: agent, focus: { isFocused = true }) {
                    wallet.settingsOpensAt = .agent
                    wallet.sheet = .settings
                } }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    ChatField(agent: agent, isFocused: $isFocused)
                        .onGeometryChange(for: Double.self) { $0.size.height } action: { if agent.draft.isEmpty, agent.editing == nil { field = $0 } }
                        .padding(.horizontal, Theme.margin)
                        .padding(.top, Self.over)
                        .padding(.bottom, under)
                        // Words dissolve on their way under the field, and nothing shows below it.
                        .background(alignment: .top) {
                            VStack(spacing: 0) {
                                LinearGradient(colors: [Theme.ground.opacity(0), Theme.ground], startPoint: .top, endPoint: .bottom).frame(height: 18)
                                Theme.ground.ignoresSafeArea(edges: .bottom)
                            }
                            .padding(.top, -12)
                            .allowsHitTesting(false)
                        }
                }
        }
        .background {
            Color.clear
                .ignoresSafeArea(.keyboard)
                .onGeometryChange(for: Double.self) { $0.size.height } action: { now in
                    height = now
                    // From the window, because every other way to read it counts the keyboard in. And not while laying
                    // out: that asks the window to lay out too, and SwiftUI gives up on the whole page.
                    let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
                    strip = windows.first.map { Double($0.safeAreaInsets.bottom) } ?? strip
                }
        }
        .onChange(of: isFocused || agent.editing != nil) { _, now in wallet.isTyping = now }
        // After this update. The menu that asked for it is still closing, and takes the keyboard down with it.
        .onChange(of: agent.draft.focusCalls) { Task { isFocused = true } }
        .onChange(of: agent.showsChats) { _, now in if now { isFocused = false } }
        .onChange(of: agent.pull != 0) { _, now in if now { (isFocused, agent.editing) = (false, nil) } }
        .onDisappear { (wallet.isTyping, agent.editing) = (false, nil) }
    }
}

private struct ChatWords: View {
    let agent: AgentModel
    let wallet: WalletModel
    let room: Double

    var body: some View {
        if let chat = agent.open, !chat.turns.isEmpty {
            Transcript(chat: chat, agent: agent, wallet: wallet, room: room)
                .id(chat.id)
                .transition(.identity)
        } else {
            // Gone before the first answer is there, or the two show through each other.
            NewChat(agent: agent, wallet: wallet, room: room)
                .transition(.asymmetric(insertion: .opacity.animation(Theme.fade), removal: .opacity.animation(.easeOut(duration: 0.06))))
        }
    }
}

/// The message field, or the shares of an amount while that has the keyboard. Nowhere to type before the yes.
private struct ChatField: View {
    let agent: AgentModel
    @FocusState.Binding var isFocused: Bool

    var body: some View {
        ZStack(alignment: .bottom) {
            if !agent.needsYes {
                ZStack(alignment: .bottom) {
                    if let editing = agent.editing {
                        AmountBar(editing: editing) { agent.editing = nil }.transition(.identity)
                    } else {
                        Composer(agent: agent, draft: agent.draft, isFocused: $isFocused).transition(.identity)
                    }
                }
                .keepsKeyboard(isFocused || agent.editing != nil)
                .transition(.trade)
            } else if agent.open != nil {
                // An old chat can still be read. The question is on the page of a new one.
                Button("Turn the agent on") { withAnimation(Theme.fade) { agent.start() } }
                    .buttonStyle(FlatButtonStyle(fill: Theme.panel, held: Theme.pressed, height: Composer.height, size: Talk.text, weight: .medium))
                    .accessibilityIdentifier("agent-turn-on")
                    .transition(.trade)
            } else {
                // As tall as the field, so the page above it keeps its height when that comes. Otherwise it moves a second time, on a clock of its own.
                AgentAgree { agent.agree(true) }.transition(.trade)
            }
        }
        // Also with nothing in it, or what fades out above the tab bar is as narrow as that.
        .frame(maxWidth: .infinity)
    }
}

private struct ChatBar: View {
    let agent: AgentModel
    let focus: () -> Void
    let settings: () -> Void

    var body: some View {
        let isNew = agent.open?.turns.isEmpty ?? true
        HStack(spacing: 12) {
            CircleButton(title: "Chats", icon: .chats) { agent.show(chats: true) }
                .accessibilityIdentifier("chats")
            Text(agent.open?.title ?? String(localized: "Agent"))
                .geist(18, .semibold)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .contentTransition(.opacity)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("chat-title")
            CircleButton(title: "New chat", icon: .newChat) {
                withAnimation(Theme.fade) { agent.start() }
                focus()
            }
            .opacity(isNew ? 0 : 1)
            .disabled(isNew)
            .accessibilityIdentifier("new-chat")
            CircleButton(title: "Agent settings", icon: .settings, action: settings)
                .accessibilityIdentifier("agent-settings")
        }
        .padding(.horizontal, Theme.margin)
        .frame(height: Theme.barHeight)
        // Not under the clock, where the page has round corners while the list shows.
        .background(Theme.ground, ignoresSafeAreaEdges: [])
    }
}

/// Before the first word: what it is for, and three things to tap. Before the first of all, what goes where.
private struct NewChat: View {
    let agent: AgentModel
    let wallet: WalletModel
    /// From the title to the field.
    @State var room: Double

    /// On a small phone the question is the page.
    private var isTight: Bool { agent.needsYes && room < 480 }
    private var ideas: [(icon: Icon.Name, text: String)] { Ideas.first(held: wallet.held) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Spacer(minLength: isTight ? 8 : 24)
                VStack(spacing: 14) {
                    if !isTight { Mark(size: 64, dropsIn: true).transition(.opacity) }
                    VStack(spacing: 4) {
                        Text("What's the plan?")
                            .geist(26, .semibold)
                        Text("It always asks before money moves.")
                            .talk()
                            .foregroundStyle(Theme.dim)
                    }
                }
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                Spacer(minLength: isTight ? 12 : 24)
                if agent.needsYes { AgentConsent().transition(.trade) } else { list.transition(.trade) }
            }
            .padding(.horizontal, Theme.margin)
            .padding(.bottom, 8)
            // At least the page. With large text it is taller, and scrolls.
            .frame(minHeight: room, alignment: .bottom)
        }
        .onScrollGeometryChange(for: Double.self) { $0.containerSize.height } action: { room = $1 }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .scrollIndicators(.hidden)
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(ideas.indices, id: \.self) { index in
                Button { agent.send(ideas[index].text) } label: {
                    HStack(spacing: 12) {
                        Icon(ideas[index].icon, size: 18)
                            .foregroundStyle(Theme.dim)
                        Text(ideas[index].text).talk()
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8)
                    .frame(minHeight: 46)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("idea-\(index)")
            }
        }
    }
}

/// Three things to tap that fit this wallet. A swap of a coin nobody holds would be the first thing a new owner sees fail.
enum Ideas {
    static func first(held: [WalletCoin]) -> [(icon: Icon.Name, text: String)] {
        guard let biggest = held.first else {
            return [
                (.receive, String(localized: "How do I add money?")), (.activity, String(localized: "What is Bitcoin worth today?")), (.bot, String(localized: "What can you do?")),
            ]
        }
        // With nothing but dollars, the other way around.
        let swap = held.first { !$0.isDollar }.map { String(localized: "Swap half my \($0.symbol) to USDC") } ?? String(localized: "Swap half my \(biggest.symbol) to BTC")
        return [(.wallet, String(localized: "What do I own right now?")), (.activity, String(localized: "What changed today?")), (.swap, swap)]
    }
}
