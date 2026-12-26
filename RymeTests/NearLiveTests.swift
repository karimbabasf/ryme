import Foundation
import Testing
@testable import Ryme

/// What NEAR, Intel and GitHub answer without a key, read by the app's own code:
///
///   TEST_RUNNER_RYME_LIVE=1 xcodebuild test ... -only-testing:RymeTests/NearLiveTests
@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1")) struct NearLiveTests {
    private let direct = NearDoor.Line(base: URL(string: "https://cloud-api.near.ai")!, admit: { $0 })

    /// Both models prove themselves right now, with nothing kept from before and then with the day's papers at hand.
    @Test func theMachinesProveThemselves() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString), papers = Papers(folder: folder)
        for model in NearDoor.Model.all {
            for round in ["first", "again"] {
                let start = ContinuousClock.now, found = Found()
                let door = NearDoor(direct, models: [model], judge: { proofs, name, nonce in
                    let arrived = ContinuousClock.now, keys = try await papers.keys(in: proofs, model: name, nonce: nonce)
                    await found.set(proofs.count, keys.count, arrived.duration(to: .now))
                    return keys
                })
                await door.warmUp()
                let result = await found.result
                print("LIVE proof \(model.name) \(round): \(result.keys) of \(result.machines) machines hold, \(start.duration(to: .now)) in all, \(result.time) of it checking")
                #expect(result.keys > 0 && result.keys == result.machines)
            }
        }
    }

    private actor Found {
        var result: (machines: Int, keys: Int, time: Duration) = (0, 0, .zero)
        func set(_ machines: Int, _ keys: Int, _ time: Duration) { result = (machines, keys, time) }
    }

    /// The newest list comes over GitHub's detours, and its signature holds.
    @Test func theNewestListIsSigned() async throws {
        var found: [Data] = []
        for name in ["golden-measurements.json", "golden-measurements.json.sigstore.json"] {
            let answer = try await Wire.papers.open(URLRequest(url: URL(string: "https://github.com/nearai/golden-measurements/releases/latest/download/" + name)!))
            #expect(answer.status == 200)
            found.append(try await answer.whole())
        }
        let newest = try NearList(found[0], signature: found[1]), ours = try SealedTests.Proof().list
        print("LIVE list published \(newest.published.ISO8601Format()), the app's own \(ours.published.ISO8601Format())")
        #expect(newest.published >= ours.published)
    }

    /// Without a key the model says no, and it still got nothing but the lock.
    @Test func withoutAKeyItSaysNo() async {
        var problem: (any Error)?
        do { for try await _ in NearDoor(direct).ask(ModelAsk(messages: [.init(role: .user, text: "hi")])) {} } catch { problem = error }
        #expect(problem as? DoorProblem == .busy)
    }
}
