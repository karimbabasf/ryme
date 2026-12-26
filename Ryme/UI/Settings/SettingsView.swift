import SwiftUI

/// The only place that talks about backup. A setting opens as a page of its own, inside this one.
struct SettingsView: View {
    enum Section: String {
        case backup, face, agent, password, language, terms
    }

    let model: WalletModel
    @State private var open: Section?
    /// Asked once, so the line stays to say that it worked.
    @State private var offersFace: Bool
    @State private var backup = BackupModel()
    @State private var leaving: LogOutSheet.Care?
    @AppStorage(Backup.key) private var isWritten = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL
    @State private var supportCopied = false

    init(model: WalletModel) {
        self.model = model
        _offersFace = State(initialValue: model.service.lacksFace)
        _open = State(initialValue: model.settingsOpensAt)
        model.settingsOpensAt = nil
    }

    var body: some View {
        PageView(title: open.map(title) ?? "Settings", back: open == nil ? nil : { show(nil) }) {
            if let open {
                Group {
                    switch open {
                    case .backup: BackupPanel(backup: backup)
                    case .face: FacePanel(model: model)
                    case .agent: if let settings = model.agent.settings { AgentPanel(agent: model.agent, settings: settings) }
                    case .password: ChangePasswordPanel(model: model)
                    case .language: LanguageList(model: model)
                    case .terms: TermsPanel()
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .transition(slide(from: 1))
            } else {
                list
                    .transition(slide(from: -1))
            }
        } footer: {
            if open == .backup { BackupFooter(backup: backup, model: model) { show(nil) } }
            if open == nil {
                HStack(spacing: 10) {
                    Lockup(height: 30)
                    Text(verbatim: "rymewallet.com")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                }
                .opacity(0.6)
                .padding(.bottom, 8)
                .transition(.trade)
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: open) { _, now in now != nil }
        .sheet(item: $leaving) { care in
            LogOutSheet(model: model, care: care) {
                leaving = nil
                show(.backup)
            }
        }
    }

    private var list: some View {
        VStack(spacing: 12) {
            VStack(spacing: 0) {
                line(.backup, icon: .key, note: isWritten ? "Your seed phrase is on paper" : "Not backed up yet", isBad: !isWritten)
                if offersFace || model.service.lacksFace { line(.face, icon: .face, note: "Off for this wallet") }
            }
            .card()
            if model.points.isOpen { points }
            VStack(spacing: 0) {
                if model.agent.settings != nil { line(.agent, icon: .bot) }
                line(.password, icon: .password)
                line(.language, icon: .language, plain: AppLanguage.name(of: model.language))
                // Without the coins there is nothing it could point at.
                if model.hasSnapshot {
                    Button(action: model.startGuide) {
                        SettingLine(title: "How Ryme works", icon: .guide) { EmptyView() }
                    }
                    .buttonStyle(PressStyle(scale: 0.98))
                    .accessibilityIdentifier("settings-guide")
                }
                line(.terms, icon: .terms)
                // A mail to us, in their own mail app. Where there is none, the address is copied, and the line says so.
                Button {
                    openURL(Support.mail()) { opened in
                        guard !opened else { return }
                        UIPasteboard.general.string = Support.address
                        withAnimation(Theme.fade) { supportCopied = true }
                    }
                } label: {
                    SettingLine(title: "Support", icon: .mail, plain: supportCopied ? String(localized: "Copied \(Support.address)") : Support.address) { EmptyView() }
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("settings-support")
                SettingLine(title: "Version", icon: .info) {
                    Text(version)
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                }
                .accessibilityElement(children: .combine)
            }
            .card()
            VStack(spacing: 0) {
                Button(action: model.lock) {
                    SettingLine(title: "Lock now", icon: .lock) { EmptyView() }
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("settings-lock")
                Button { Task { leaving = await .needed(model) } } label: {
                    SettingLine(title: "Log out", icon: .logOut) { EmptyView() }
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("settings-log-out")
            }
            .card()
        }
    }

    /// Off is off: nothing about points is sent and nothing is shown.
    private var points: some View {
        let points = model.points
        return SwitchCard(
            title: "Points", icon: .points, note: points.isOn ? PointsModel.consent : "Off. Nothing about points is sent, and what was counted waits for you.",
            isOn: Binding { points.isOn } set: { on in
                points.turn(on: on)
                if on { Task { await points.sayHello() } }
            }, id: "settings-points"
        )
    }

    private func line(_ section: Section, icon: Icon.Name, note: LocalizedStringResource? = nil, plain: String? = nil, isBad: Bool = false) -> some View {
        Button { show(section) } label: {
            SettingLine(title: title(section), icon: icon, note: note, plain: plain, isBad: isBad) {
                Icon(.forward, size: 18)
                    .foregroundStyle(Theme.dim)
            }
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityIdentifier("settings-\(section.rawValue)")
    }

    private func slide(from side: Double) -> AnyTransition {
        reduceMotion ? .trade : .trade.combined(with: .offset(x: side * 36))
    }

    private func title(_ section: Section) -> LocalizedStringResource {
        switch section {
        case .backup: "Backup"
        case .face: "Turn on \(Biometrics.name)"
        case .agent: "Agent"
        case .password: "Change password"
        case .language: "Language"
        case .terms: "Terms"
        }
    }

    private var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
    }

    private func show(_ section: Section?) {
        withAnimation(Theme.spring) {
            open = section
            backup.close()
        }
    }
}

struct SettingLine<Trailing: View>: View {
    let title: LocalizedStringResource
    let icon: Icon.Name
    var note: LocalizedStringResource?
    /// As it stands. In a localized text a mail address turns into a link of its own.
    var plain: String?
    var isBad = false
    @ViewBuilder let trailing: Trailing

    private var shown: Text? { note.map { Text($0) } ?? plain.map { Text(verbatim: $0) } }

    var body: some View {
        HStack(spacing: 14) {
            Icon(icon, size: 18)
                .frame(width: 36, height: 36)
                .background(Theme.top, in: .circle)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .geist(17, .medium)
                if let shown {
                    shown
                        .geist(15)
                        .foregroundStyle(isBad ? Theme.down : Theme.dim)
                }
            }
            Spacer(minLength: 8)
            trailing
        }
        .padding(.horizontal, Theme.inset)
        .frame(minHeight: shown == nil ? 64 : 72)
        .contentShape(.rect)
    }
}
