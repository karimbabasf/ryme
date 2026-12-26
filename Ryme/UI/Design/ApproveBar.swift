import SwiftUI

/// The last button of every flow that moves money. Face ID first. If it says no, a small sheet takes the password, with
/// everything that is being approved still in sight behind it.
struct ApproveBar: View {
    let title: String
    var isReady = true
    var safe: LocalizedStringResource = "Your money has not moved."
    /// Asks for Face ID as soon as it appears.
    var startsAlone = false
    /// What is being approved. A note about the last try leaves when this changes.
    var subject: AnyHashable?
    var id = "approve"
    /// For somebody who has no password to give either. Runs once the password sheet is gone.
    var lockedOut: (() -> Void)?
    /// Off where the password alone must not be enough.
    var takesPassword = true
    /// What it does before it asks for the face, "Getting the final price", where that takes a moment. Nil where the face comes at once.
    var first: LocalizedStringResource?
    /// "Swapping", from the face on.
    var going: LocalizedStringResource?
    /// What the password's own button says it does.
    var verb: LocalizedStringResource = "Approve"
    /// Returns what went wrong, or nil when it was sent.
    let approve: (WalletApproval) async -> WalletProblem?

    @State private var isAsking = false
    @State private var turn = ApprovalTurn.face
    @State private var asksPassword = false
    @State private var isLockedOut = false
    /// What stopped the last try, when it was neither the face nor the password.
    @State private var trouble: WalletProblem?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let trouble, !isAsking {
                Text("\(Text(safe)) \(trouble.reason)")
                    .geist(15)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("approve-trouble")
                    .transition(.trade)
                    .onAppear { AccessibilityNotification.Announcement("\(safe.inAppLanguage) \(trouble.reason)").post() }
            }
            Button(action: useFaceID) {
                if isAsking {
                    HStack(spacing: 10) {
                        Spinner()
                        Text(waiting).id(turn).transition(.trade)
                    }
                    .transition(.trade)
                } else {
                    HStack(spacing: 10) {
                        if isReady { Icon(.face, size: 22) }
                        Text(title)
                    }
                    .id(title)
                    .transition(.trade)
                }
            }
            .buttonStyle(.primary)
            .disabled(!isReady || isAsking)
            // The picture on it says so to everybody else.
            .accessibilityHint("Asks for \(Biometrics.name)")
            .accessibilityIdentifier(id)
        }
        .task { if startsAlone { useFaceID() } }
        .onChange(of: subject) { trouble = nil }
        .sheet(isPresented: $asksPassword) {
            guard isLockedOut else { return }
            isLockedOut = false
            lockedOut?()
        } content: {
            PasswordSheet(safe: safe, verb: verb, lockedOut: lockedOut.map { _ in { (isLockedOut, asksPassword) = (true, false) } }) { password in
                let problem = await approve(.password(password))
                if let problem, problem.isAboutPassword { return problem }
                asksPassword = false
                withAnimation(Theme.spring) { trouble = problem }
                return nil
            }
        }
    }

    private var waiting: LocalizedStringResource {
        let face: LocalizedStringResource = "Waiting for \(Biometrics.name)"
        return switch turn {
        case .price: first ?? face
        case .face: face
        case .going: going ?? face
        }
    }

    private func useFaceID() {
        guard isReady, !isAsking else { return }
        (isAsking, turn) = (true, first == nil ? .face : .price)
        Task {
            let problem = await ApprovalTurn.$onTurn.withValue({ next in withAnimation(Theme.fade) { turn = next } }, operation: { await approve(.faceID) })
            withAnimation(Theme.spring) {
                isAsking = false
                trouble = problem == .faceIDRefused && takesPassword ? nil : problem
            }
            asksPassword = problem == .faceIDRefused && takesPassword
        }
    }
}

private struct PasswordSheet: View {
    let safe: LocalizedStringResource
    let verb: LocalizedStringResource
    let lockedOut: (() -> Void)?
    /// What was wrong with the password, or nil.
    let approve: (String) async -> WalletProblem?
    @State private var password = ""
    @State private var problem: WalletProblem?
    @State private var isWorking = false
    @FocusState private var isFocused: Bool

    var body: some View {
        CardSheet {
            HStack(spacing: 12) {
                Icon(.face, size: 26)
                Text("\(Biometrics.name) didn't work")
                    .geist(20, .semibold)
                    .accessibilityAddTraits(.isHeader)
            }
            Text("\(Text(safe)) \(problem?.reason ?? String(localized: "Use your wallet password instead."))")
                .geist(17)
                .foregroundStyle(problem == nil ? Theme.dim : Theme.down)
                .fixedSize(horizontal: false, vertical: true)
                .id(problem?.reason)
                .transition(.trade)
                .accessibilityIdentifier("approve-note")
                .onChange(of: problem) { if let problem { AccessibilityNotification.Announcement(problem.reason).post() } }
            PasswordField(title: "Password", text: $password, isFocused: $isFocused, submit: send)
            VStack(spacing: 4) {
                Button(action: send) {
                    WorkingLabel(isWorking: isWorking, text: Text(verb))
                }
                .buttonStyle(.primary)
                .disabled(password.isEmpty || isWorking)
                .accessibilityIdentifier("approve-password")
                if let lockedOut {
                    Button("Forgot it?", action: lockedOut)
                        .buttonStyle(.bare)
                        .disabled(isWorking)
                        .accessibilityIdentifier("forgot-password")
                }
            }
            .padding(.top, 8)
        }
        .sensoryFeedback(.error, trigger: problem) { _, now in now != nil }
        .onAppear { isFocused = true }
        .interactiveDismissDisabled(isWorking)
    }

    private func send() {
        guard !password.isEmpty, !isWorking else { return }
        isWorking = true
        problem = nil
        Task {
            let found = await approve(password)
            password = ""
            withAnimation(Theme.spring) {
                isWorking = false
                problem = found
            }
            isFocused = found != nil
        }
    }
}

/// A small sheet, exactly as tall as what is in it.
struct CardSheet<Content: View, Footer: View>: View {
    @ViewBuilder let content: Content
    /// Stays under the thumb when the rest is taller than the phone.
    @ViewBuilder let footer: Footer
    @State private var tall = 0.0
    @State private var foot = 0.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) { content }
                .padding(.horizontal, 24)
                .padding(.top, 44)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self, of: \.size.height) { now in
                    // It opens at its height. After that it moves with whatever changed inside.
                    withAnimation(tall == 0 ? nil : Theme.spring) { tall = now }
                }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .softBottom()
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 14) { footer }
                .padding(.horizontal, 24)
                .padding(.top, 14)
                .padding(.bottom, 12)
                .background(Theme.ground)
                .onGeometryChange(for: CGFloat.self, of: \.size.height) { foot = $0 }
        }
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
        .modifier(SheetHeight(height: tall == 0 ? 320 : tall + foot))
        // Apple's handle sits 5 pt under the edge, which looks cut off on corners this round.
        .overlay(alignment: .top) {
            Capsule()
                .fill(Color(hex: 0xD9D9DE))
                .frame(width: 36, height: 4)
                .padding(.top, 12)
                .accessibilityHidden(true)
        }
        .presentationDragIndicator(.hidden)
        .presentationCornerRadius(Theme.sheetRadius)
        .presentationBackground(Theme.ground)
        .preferredColorScheme(.light)
    }
}

extension CardSheet where Footer == EmptyView {
    init(@ViewBuilder content: () -> Content) { self.init(content: content, footer: { EmptyView() }) }
}

/// The sheet's height, frame by frame. A new detent alone puts the sheet there at once, ahead of what is inside it.
private struct SheetHeight: ViewModifier, @MainActor Animatable {
    var height: Double
    var animatableData: Double {
        get { height }
        set { height = newValue }
    }

    func body(content: Content) -> some View { content.presentationDetents([.height(height)]) }
}

extension WalletProblem {
    /// Another try at the password can still get past these.
    var isAboutPassword: Bool {
        switch self {
        case .wrongPassword, .waitToTry: true
        default: false
        }
    }
}
