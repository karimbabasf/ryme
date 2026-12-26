import SwiftUI

@main
struct RymeApp: App {
    @UIApplicationDelegateAdaptor private var keyboards: Keyboards
    @State private var model: WalletModel?

    init() {
        Curtain.shared.hang()
        #if DEBUG
        guard CommandLine.arguments.contains("-sample") else { return }
        FilmClock.start()
        let sample = SampleWallet(arguments: CommandLine.arguments)
        let lockAfter: Duration = CommandLine.arguments.contains("-impatient") ? .seconds(2) : .seconds(300)
        let defaults = UserDefaults(suiteName: "sample")!
        defaults.removePersistentDomain(forName: "sample")
        // An open wallet has been through the first pages, where its owner is asked.
        if sample.startsOpen, !CommandLine.arguments.contains("-no-points") { defaults.set(true, forKey: PointsModel.consentKey) }
        let model = WalletModel(service: sample, startsOpen: sample.startsOpen, lockAfter: lockAfter, defaults: defaults)
        SamplePrompt.start(model, arguments: CommandLine.arguments)
        _model = State(initialValue: model)
        #endif
    }

    var body: some Scene {
        WindowGroup {
            if let model { RootView(model: model) } else { FindingWallet { if model == nil { model = $0 } } }
        }
    }
}

/// Only Apple's keyboard. One from another company could read the seed phrase and the password.
private final class Keyboards: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, shouldAllowExtensionPointIdentifier point: UIApplication.ExtensionPointIdentifier) -> Bool {
        point != .keyboard
    }
}
