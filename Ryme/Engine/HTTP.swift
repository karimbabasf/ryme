import Foundation

/// One request and its answer: the body and the status. A closure, so a test can stand in for the network.
struct HTTP: Sendable {
    var send: @Sendable (URLRequest) async throws -> (Data, Int)

    /// No reply came back: offline, timed out, or cut off. For a request that moves money this is not a failure.
    struct NoAnswer: Error { var service: Service? }

    static let live = over(.quiet)

    /// For what must not fit together with anything else this phone sends: connections of its own, no cookies, and the same headers from everybody.
    static let nameless = over(.nameless)

    /// An answer is read up to `cap` bytes, counted while it comes in. The longest one the wallet asks for is well under a megabyte.
    static func over(_ configuration: URLSessionConfiguration, cap: Int = 4_000_000) -> HTTP {
        let read = reading(URLSession(configuration: configuration), cap: cap, followsRedirects: true)
        return HTTP { request in
            // Too long is no answer either: nobody may take it for a no from a service that was handed money.
            do { return try await read.send(request) } catch is Web.Problem { throw NoAnswer() }
        }
    }

    func get(_ url: URL, timeout: TimeInterval = 10) async throws -> (Data, Int) {
        try await send(URLRequest(url: url, timeoutInterval: timeout))
    }

    func post(_ url: URL, _ body: JSON, timeout: TimeInterval = 10) async throws -> (Data, Int) {
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body.data
        return try await send(request)
    }

    /// For reads, which are safe to ask again: up to three tries while the service is busy or silent.
    static func retrying<T>(_ ask: () async throws -> T) async throws -> T {
        try await retrying { _ in try await ask() }
    }

    /// The same, for whoever asks somebody else the second time.
    static func retrying<T>(_ ask: (_ attempt: Int) async throws -> T) async throws -> T {
        for (attempt, pause) in [0.4, 1.0].enumerated() {
            do { return try await ask(attempt) } catch is NoAnswer { try await Task.sleep(for: .seconds(pause)) }
        }
        return try await ask(2)
    }
}

extension URLSessionConfiguration {
    static var quiet: URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        // iOS puts the app's name in the user agent unless it is told not to.
        configuration.httpAdditionalHeaders = ["User-Agent": "CFNetwork"]
        return configuration
    }

    /// See `HTTP.nameless`.
    static var nameless: URLSessionConfiguration {
        let configuration = quiet
        (configuration.httpCookieStorage, configuration.httpShouldSetCookies) = (nil, false)
        configuration.httpAdditionalHeaders?["Accept-Language"] = "en"
        return configuration
    }
}
