import SwiftUI

/// Finds out whether this phone holds a wallet, before any other screen. A phone that can't say is not a phone without
/// one: offering a new wallet there would hide the old one.
struct FindingWallet: View {
    let found: (WalletModel) -> Void
    @State private var isStuck = false
    @State private var attempt = 0
    @Environment(\.scenePhase) private var scenePhase

    private struct Try: Equatable {
        let attempt: Int
        let isActive: Bool
    }

    var body: some View {
        ZStack {
            Theme.ground.ignoresSafeArea()
            if isStuck {
                FrontPage(note: "This phone can't read its Keychain right now, so Ryme can't open your wallet yet. Nothing is lost.") {
                    Button("Try again") { attempt += 1 }
                        .buttonStyle(.primary)
                        .accessibilityIdentifier("find-again")
                }
                .transition(.opacity)
            }
        }
        .foregroundStyle(Theme.ink)
        .preferredColorScheme(.light)
        .task(id: Try(attempt: attempt, isActive: scenePhase == .active)) {
            do throws(WalletProblem) {
                #if DEBUG
                let live = CommandLine.arguments.contains("-stand-in") ? try await LiveWallet(engine, door: StandInModel()) : try await LiveWallet(engine)
                #else
                let live = try await LiveWallet(engine)
                #endif
                // Becoming active starts this again. Only the last one may open, or Face ID would unlock a wallet nobody sees.
                if !Task.isCancelled {
                    let model = WalletModel(service: live)
                    if let brain = live.brain { model.agent.connect(brain, candles: Candles()) }
                    found(model)
                }
            } catch {
                if !Task.isCancelled { withAnimation(Theme.fade) { isStuck = true } }
            }
        }
    }

    private var engine: Wallet {
        #if DEBUG
        .launched()
        #else
        Wallet()
        #endif
    }
}
