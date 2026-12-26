import SwiftUI
import Synchronization

/// The language Ryme speaks. iOS picks it from the phone's own languages. One picked in here is kept where iOS looks when Ryme starts, and until then the app
/// speaks it by itself: `Text` by the environment's locale, every other sentence by the initializer below.
enum AppLanguage {
    static let codes = ["en", "ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"]

    /// Only what was picked since Ryme was opened. After that iOS does all of it.
    private static let picked = Mutex<String?>(nil)

    static var code: String { picked.withLock { $0 } ?? Bundle.main.preferredLocalizations.first ?? "en" }

    /// Nil while iOS speaks the right one by itself. The region stays the phone's, as with a language picked in iOS Settings.
    static var locale: Locale? {
        picked.withLock { $0 }.map { Locale(identifier: [$0, Locale.current.region?.identifier].compactMap(\.self).joined(separator: "_")) }
    }

    static func pick(_ code: String) {
        UserDefaults.standard.set([code], forKey: "AppleLanguages")
        picked.withLock { $0 = code == Bundle.main.preferredLocalizations.first ? nil : code }
    }

    /// In its own words, the way its speakers look for it in a list: "Deutsch". With `other`, in the words of that language.
    static func name(of code: String, in other: String? = nil) -> String {
        let locale = Locale(identifier: other ?? code), name = locale.localizedString(forIdentifier: code) ?? code
        return name.prefix(1).capitalized(with: locale) + name.dropFirst()
    }
}

/// This one stands before Foundation's own everywhere in the app, which hears of a picked language only at the next start. Until one is picked it is the same.
extension String {
    init(localized key: String.LocalizationValue) {
        guard AppLanguage.locale != nil else {
            self.init(localized: key, table: nil)
            return
        }
        self = LocalizedStringResource(key).inAppLanguage
    }
}

extension LocalizedStringResource {
    /// For where words are glued into others or kept. `Text` finds the language by itself.
    var inAppLanguage: String {
        var resource = self
        if let locale = AppLanguage.locale { resource.locale = locale }
        return String(localized: resource, options: String.LocalizationOptions())
    }
}

/// Every language in its own words, and under that in the words of now, so both the person and whoever helps them can find it.
struct LanguageList: View {
    let model: WalletModel

    var body: some View {
        let now = AppLanguage.code
        VStack(spacing: 0) {
            ForEach(AppLanguage.codes, id: \.self) { code in
                let own = AppLanguage.name(of: code), here = AppLanguage.name(of: code, in: now)
                Button { model.speak(code) } label: {
                    HStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: own)
                                .geist(17, .medium)
                            if here != own {
                                Text(verbatim: here)
                                    .geist(15)
                                    .foregroundStyle(Theme.dim)
                            }
                        }
                        Spacer(minLength: 8)
                        if code == now { Icon(.check, size: 18) }
                    }
                    .padding(.horizontal, Theme.inset)
                    .frame(minHeight: 64)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(code == now ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("language-\(code)")
            }
        }
        .card()
    }
}
