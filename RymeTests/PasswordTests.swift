import Foundation
import Testing
@testable import Ryme

struct PasswordTests {
    @Test(arguments: ["password", "12345", "short one", ""]) func tooShort(_ password: String) { #expect(PasswordRule.problem(password) == .short) }

    @Test(arguments: [
        "1234567890", "0987654321", "Password123!", "password2026", "qwertyuiop", "qwertyqwerty", "aaaaaaaaaaaa", "          ", "1212121212",
        "abcdefghij", "sunshine2024", "!!Dragon1999", "iloveyou12345",
    ]) func tooEasy(_ password: String) { #expect(PasswordRule.problem(password) == .easy) }

    @Test(arguments: ["correct horse", "a brand new one", "caf\u{E9} au lait", "k7#mQ2vLx9", "violet tractor soup"]) func good(_ password: String) {
        #expect(PasswordRule.problem(password) == nil)
    }

    private final class Clock: @unchecked Sendable { var now = 1000.0 }

    @Test func guessingGetsSlowAndStaysSlow() async throws {
        let store = MemoryStore(), suite = freshSuite(), clock = Clock()
        func vault() -> Vault { Vault(store: store, suite: suite, uptime: { clock.now }) }
        let first = vault()
        _ = try await first.create(password: password)
        for _ in 0..<4 { await #expect(throws: VaultError.wrongPassword) { try await first.opens("wrong horse") } }
        await #expect(throws: VaultError.waitToTry(seconds: 30)) { try await first.opens("wrong horse") }
        // Not even the right one, and not after the app was ended or put on the phone again.
        await #expect(throws: VaultError.waitToTry(seconds: 30)) { try await vault().opens(password) }
        // Asking while it waits does not make the wait longer.
        clock.now += 29
        await #expect(throws: VaultError.waitToTry(seconds: 1)) { try await vault().opens(password) }
        // Face ID is another way in, and clears it.
        clock.now += 2
        await #expect(throws: VaultError.waitToTry(seconds: 60)) { try await vault().opens("wrong horse") }
        _ = try await vault().withKey(.face(reason: "Test")) { $0.accountId }
        #expect(try await vault().opens(password))
        await #expect(throws: VaultError.wrongPassword) { try await vault().opens("wrong horse") }
    }

    @Test func aRestartStartsTheWaitAgainAndThenItEnds() async throws {
        let store = MemoryStore(), clock = Clock()
        let vault = Vault(store: store, suite: freshSuite(), uptime: { clock.now })
        _ = try await vault.create(password: password)
        for _ in 0..<5 { _ = try? await vault.opens("wrong horse") }
        clock.now = 5
        await #expect(throws: VaultError.waitToTry(seconds: 30)) { try await vault.opens(password) }
        clock.now = 34
        await #expect(throws: VaultError.waitToTry(seconds: 1)) { try await vault.opens(password) }
        clock.now = 36
        #expect(try await vault.opens(password))
    }

    @Test func aLockedPhoneIsNotAMiss() async throws {
        let store = MemoryStore()
        let vault = Vault(store: store, suite: freshSuite())
        _ = try await vault.create(password: password)
        for _ in 0..<8 {
            store.phoneLocked = true
            await #expect(throws: VaultError.phoneLocked) { try await vault.opens(password) }
            store.phoneLocked = false
        }
        #expect(try await vault.opens(password))
    }

    @Test func theLongestWaitIsAnHour() {
        #expect((0...20).map { Misses(count: $0).wait } == [0, 0, 0, 0, 0, 30, 60, 300, 900] + Array(repeating: 3600, count: 12))
    }
}
