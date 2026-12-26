import SwiftUI

/// iOS keeps a picture of the last page for the app switcher. Nobody's money or chat is on it. A window of its own, because a sheet lies over the
/// page that opened it, whatever that page draws.
@MainActor
final class Curtain {
    static let shared = Curtain()
    private(set) var windows: [UIWindow] = []

    /// By UIKit's own word: SwiftUI's `scenePhase` says "background" only after the picture is taken.
    func hang() {
        let center = NotificationCenter.default
        center.addObserver(forName: UIScene.didEnterBackgroundNotification, object: nil, queue: nil) { _ in MainActor.assumeIsolated { Curtain.shared.fall() } }
        // A turn later, so that a wallet that locks while it was away does so behind it.
        center.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: nil) { _ in Task { @MainActor in Curtain.shared.rise() } }
    }

    func fall() {
        guard windows.isEmpty else { return }
        windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.map { scene in
            let window = UIWindow(windowScene: scene), page = UIHostingController(rootView: CurtainPage())
            page.view.backgroundColor = UIColor(Theme.ground)
            window.rootViewController = page
            window.windowLevel = .alert + 1
            window.isHidden = false
            // The picture is taken as soon as the app has gone, so nothing may wait for the next frame.
            window.layoutIfNeeded()
            return window
        }
    }

    func rise() {
        for window in windows { window.isHidden = true }
        windows = []
    }
}

private struct CurtainPage: View {
    var body: some View {
        ZStack {
            Theme.ground.ignoresSafeArea()
            Lockup(height: 40)
        }
        .foregroundStyle(Theme.ink)
    }
}
