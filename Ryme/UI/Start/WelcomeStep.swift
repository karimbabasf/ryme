import SwiftUI

struct WelcomeStep: View {
    let model: WalletModel
    /// This app had a wallet on another phone, and the key stayed there.
    let isKeyBehind: Bool
    let create: () -> Void
    let restore: () -> Void
    @State private var picksLanguage = false

    var body: some View {
        FrontPage(note: isKeyBehind
            ? "Your wallet's key is still on your old phone, so don't erase that one. Your seed phrase brings the wallet here."
            : "The simple way to hold crypto.") {
            VStack(spacing: 4) {
                if isKeyBehind { restoring.buttonStyle(.primary) }
                Button("Create a wallet", action: create)
                    .buttonStyle(isKeyBehind ? .bare : .primary)
                    .accessibilityIdentifier("create")
                if !isKeyBehind { restoring.buttonStyle(.bare) }
            }
        }
        .overlay(alignment: .topTrailing) {
            language
                .modifier(Enters(order: 5))
        }
        .sheet(isPresented: $picksLanguage) {
            CardSheet {
                Text("Language")
                    .geist(30, .semibold)
                    .accessibilityAddTraits(.isHeader)
                LanguageList(model: model)
                    .padding(.horizontal, -8)
            }
        }
        // The one that was on already changes nothing else.
        .onChange(of: model.language) { picksLanguage = false }
    }

    /// Before anything has to be read.
    private var language: some View {
        Button { picksLanguage = true } label: {
            HStack(spacing: 8) {
                Icon(.language, size: 18)
                Text(verbatim: AppLanguage.name(of: model.language))
                    .geist(15, .medium)
            }
            .padding(.leading, 12)
            .padding(.trailing, 16)
            .frame(minHeight: 40)
            .background(Theme.panel, in: .capsule)
            .frame(minHeight: 44)
            .contentShape(.capsule)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(Text("Language"))
        .accessibilityValue(Text(verbatim: AppLanguage.name(of: model.language)))
        .accessibilityIdentifier("language")
        .padding(.trailing, Theme.margin)
        .padding(.top, 8)
    }

    private var restoring: some View {
        Button("I already have a Ryme wallet", action: restore)
            .accessibilityIdentifier("restore")
    }
}

/// The cubes land, the name follows, and the rest comes up under it.
struct FrontPage<Actions: View>: View {
    let note: LocalizedStringResource
    @ViewBuilder let actions: Actions

    var body: some View {
        VStack(spacing: 0) {
            Spacer()
            Lockup(height: 78, dropsIn: true)
            Text(note)
                .geist(17)
                .foregroundStyle(Theme.dim)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 14)
                .padding(.horizontal, 12)
                .modifier(Enters(order: 4))
            Spacer()
            Spacer().frame(maxHeight: 60)
            actions
                .modifier(Enters(order: 5))
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Theme.margin)
        .padding(.bottom, 4)
        .ignoresSafeArea(.keyboard, edges: .bottom)
    }
}
