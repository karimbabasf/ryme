// swift-tools-version:5.9
import PackageDescription

// Trust Wallet's wallet-core 4.11.2, https://github.com/trustwallet/wallet-core, Apache-2.0.
// The two binaries and checksums are the ones in the Package.swift attached to that release. Do not point Xcode at
// the repository instead: the Package.swift inside its 4.11.2 tag still downloads 4.2.9.
let package = Package(
    name: "WalletCore",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "WalletCore", targets: ["WalletCore", "WalletCoreSwiftProtobuf"]),
    ],
    targets: [
        .binaryTarget(
            name: "WalletCore",
            url: "https://github.com/trustwallet/wallet-core/releases/download/4.11.2/WalletCore.xcframework.zip",
            checksum: "985c21c656f5543e33eb075ad4c05b065ab885f8788edd1446c55343bb24833e"
        ),
        .binaryTarget(
            name: "WalletCoreSwiftProtobuf",
            url: "https://github.com/trustwallet/wallet-core/releases/download/4.11.2/WalletCoreSwiftProtobuf.xcframework.zip",
            checksum: "032c33e682cdd19850d19c4f0525b920c2e0f411fa52f1f36855d707533efb12"
        ),
    ]
)
