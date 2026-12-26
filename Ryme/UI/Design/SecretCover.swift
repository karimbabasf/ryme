import SwiftUI

extension View {
    /// Hides the seed phrase in the app switcher, while the screen is recorded or mirrored, and after a screenshot. `isEmpty`: nothing secret is in it yet.
    func coveredWhenSeen(isEmpty: Bool = false) -> some View { modifier(SecretCover(isEmpty: isEmpty)) }
}

/// Whether somebody else can see this screen now: a recording, a mirror, a shared screen.
enum Watched {
    static func isOn(_ isCaptured: Bool) -> Bool {
        #if DEBUG
        isCaptured || CommandLine.arguments.contains("-captured")
        #else
        isCaptured
        #endif
    }
}

private struct SecretCover: ViewModifier {
    let isEmpty: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.isSceneCaptured) private var isCaptured
    /// iOS says it once the photo is made, so all that can be done is to say what it holds.
    @State private var isPhotographed = false

    private var isWatched: Bool { Watched.isOn(isCaptured) }
    private var isCovered: Bool { scenePhase != .active || isWatched || isPhotographed }

    func body(content: Content) -> some View {
        // In one stack: the longest words of the cover may need more room than what it hides.
        ZStack {
            content
                .opacity(isCovered ? 0 : 1)
                .accessibilityHidden(isCovered)
            if isCovered { cover }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.userDidTakeScreenshotNotification)) { _ in
            if !isEmpty { isPhotographed = true }
        }
        #if DEBUG
        .task { await Self.pretendAPhoto() }
        #endif
    }

    private var cover: some View {
        VStack(spacing: 16) {
            if isPhotographed, !isWatched, scenePhase == .active {
                Text("You took a screenshot, so these words are hidden. Whoever sees that photo can take your money. Delete it in Photos, and in Recently Deleted too.")
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("photographed")
                Button("I deleted it") { withAnimation(Theme.fade) { isPhotographed = false } }
                    .buttonStyle(FlatButtonStyle(fill: Theme.top, held: Theme.pressed, height: 48, weight: .medium))
                    .accessibilityIdentifier("photo-deleted")
            } else {
                Text(isWatched ? "Hidden while this screen is being recorded or shared." : "Hidden")
                    .accessibilityIdentifier("covered")
            }
        }
        .geist(17)
        .foregroundStyle(Theme.dim)
        .multilineTextAlignment(.center)
        .padding(Theme.inset)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.panel, in: .rect(cornerRadius: Theme.radius))
    }

    #if DEBUG
    @MainActor private static var isPretended = false
    /// No test can press the two buttons.
    @MainActor private static func pretendAPhoto() async {
        guard CommandLine.arguments.contains("-photographed"), !isPretended else { return }
        isPretended = true
        try? await Task.sleep(for: .seconds(1.5))
        NotificationCenter.default.post(name: UIApplication.userDidTakeScreenshotNotification, object: nil)
    }
    #endif
}
