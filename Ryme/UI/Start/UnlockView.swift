import SwiftUI

struct UnlockView: View {
    let model: WalletModel
    @State private var lacksFace = false
    @State private var isLockedOut = false
    @State private var recovers = false
    /// Chosen on the sheet. The page comes once that is gone.
    @State private var hasPhrase = false
    /// The seed phrase set it, and the wallet did not open by itself after that.
    @State private var hasNewPassword = false

    private var note: LocalizedStringResource {
        if hasNewPassword { return "Your new password is set. Use it to open your wallet." }
        return switch (model.service.isLeftover, lacksFace) {
        case (true, false): "Your wallet is still on this phone from before. Open it with \(Biometrics.name) or your wallet password."
        case (true, true): "Your wallet is still on this phone from before. Open it with your wallet password."
        case (false, true): "\(Biometrics.name) is off for this wallet, because the phone had none or its faces changed. Use your password. Settings turns it on again."
        case (false, false): "Locked. Nobody sees your money but you."
        }
    }

    var body: some View {
        FrontPage(note: note) {
            VStack(spacing: 4) {
                ApproveBar(title: String(localized: "Unlock"), safe: "Your wallet is still locked.", startsAlone: !model.isLockedByHand, lockedOut: { isLockedOut = true }, verb: "Unlock", approve: unlock)
                // The way on for somebody with neither the password nor the face.
                Button("Can't get in?") { isLockedOut = true }
                    .buttonStyle(.bare)
                    .accessibilityIdentifier("locked-out")
            }
        }
        .sheet(isPresented: $isLockedOut) {
            (recovers, hasPhrase) = (hasPhrase, false)
        } content: {
            LockedOutSheet(model: model) { (hasPhrase, isLockedOut) = (true, false) }
        }
        .fullScreenCover(isPresented: $recovers) { RecoverView(model: model) { hasNewPassword = true } }
    }

    private func unlock(_ approval: WalletApproval) async -> WalletProblem? {
        do throws(WalletProblem) {
            try await model.service.unlock(approval)
            model.enter()
            return nil
        } catch {
            withAnimation(Theme.fade) { lacksFace = model.service.lacksFace }
            return error
        }
    }
}
