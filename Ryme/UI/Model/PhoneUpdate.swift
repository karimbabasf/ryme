import Foundation

/// iOS 18.7.3 and 26.2, both of 2025-12-12, close two holes in WebKit that Apple says were used in attacks on people's phones (CVE-2025-43529 and
/// CVE-2025-14174, support.apple.com/en-us/125885 and 125884). A seed phrase is not made, typed or shown on a phone from before. The wallet still opens and pays.
enum PhoneUpdate {
    static func isNeeded(on version: OperatingSystemVersion) -> Bool {
        let number = (version.majorVersion, version.minorVersion, version.patchVersion)
        return number < (18, 7, 3) || (number >= (26, 0, 0) && number < (26, 2, 0))
    }

    static var isNeeded: Bool { isNeeded(on: here) }

    private static var here: OperatingSystemVersion {
        #if DEBUG
        if let said = CommandLine.arguments.firstIndex(of: "-ios").flatMap({ CommandLine.arguments.dropFirst($0 + 1).first }) {
            let parts = said.split(separator: ".").compactMap { Int($0) } + [0, 0, 0]
            return .init(majorVersion: parts[0], minorVersion: parts[1], patchVersion: parts[2])
        }
        #endif
        return ProcessInfo.processInfo.operatingSystemVersion
    }
}
