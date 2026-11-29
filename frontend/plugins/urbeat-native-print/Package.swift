// swift-tools-version: 5.9
import PackageDescription

// Read by `npx cap sync ios`: the package name and the product name must both be `UrbeatNativePrint`,
// because `@capacitor/cli` writes `.package(name: "UrbeatNativePrint", path: ...)` and
// `.product(name: "UrbeatNativePrint", package: "UrbeatNativePrint")` into `ios/App/CapApp-SPM`.
let package = Package(
    name: "UrbeatNativePrint",
    platforms: [.iOS(.v15)],
    products: [
        .library(
            name: "UrbeatNativePrint",
            targets: ["UrbeatNativePrint"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.4.2")
    ],
    targets: [
        .target(
            name: "UrbeatNativePrint",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm")
            ],
            path: "ios/Sources")
    ]
)
