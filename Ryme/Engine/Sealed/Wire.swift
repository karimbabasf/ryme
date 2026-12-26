import Foundation

/// A request whose answer is read while it comes in, with its headers. A closure, so a test can stand in for the network.
struct Wire: Sendable {
    struct Answer: Sendable {
        let status: Int
        /// By their names in small letters.
        let headers: [String: String]
        let pieces: AsyncThrowingStream<Data, any Error>

        func whole() async throws -> Data {
            var all = Data()
            for try await piece in pieces { all += piece }
            try Task.checkCancellation()
            return all
        }
    }

    /// Throws `HTTP.NoAnswer` when there is none, and so does the stream when it breaks off.
    var open: @Sendable (URLRequest) async throws -> Answer

    static let live = Wire(.ephemeral)

    /// `leadsTo` are the only hosts it may be sent on to. No cookie is kept, and nothing is read past `cap` bytes.
    init(_ configuration: URLSessionConfiguration, leadsTo hosts: Set<String> = [], cap: Int = 8_000_000) {
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        (configuration.httpShouldSetCookies, configuration.httpCookieAcceptPolicy) = (false, .never)
        // iOS puts the app's name in the user agent unless it is told not to.
        configuration.httpAdditionalHeaders = ["User-Agent": "CFNetwork"]
        let session = URLSession(configuration: configuration)
        open = { request in
            let task = session.dataTask(with: request), reader = Reader(task, hosts, cap)
            task.delegate = reader
            return try await withTaskCancellationHandler { try await withCheckedThrowingContinuation { reader.start($0) } } onCancel: { task.cancel() }
        }
    }

    init(open: @escaping @Sendable (URLRequest) async throws -> Answer) { self.open = open }
}

private final class Reader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let task: URLSessionDataTask, hosts: Set<String>, cap: Int
    private let pieces: AsyncThrowingStream<Data, any Error>, feed: AsyncThrowingStream<Data, any Error>.Continuation
    private let lock = NSLock()
    private var waiting: CheckedContinuation<Wire.Answer, any Error>?
    private var size = 0

    init(_ task: URLSessionDataTask, _ hosts: Set<String>, _ cap: Int) {
        (self.task, self.hosts, self.cap) = (task, hosts, cap)
        (pieces, feed) = AsyncThrowingStream.makeStream()
    }

    func start(_ waiting: CheckedContinuation<Wire.Answer, any Error>) {
        lock.withLock { self.waiting = waiting }
        // Whoever stops listening stops the request too.
        feed.onTermination = { [task] _ in task.cancel() }
        task.resume()
    }

    private func take() -> CheckedContinuation<Wire.Answer, any Error>? {
        lock.withLock {
            defer { waiting = nil }
            return waiting
        }
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(request.url?.scheme == "https" && hosts.contains(request.url?.host() ?? "") ? request : nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        let answer = response as? HTTPURLResponse
        let headers = (answer?.allHeaderFields ?? [:]).reduce(into: [String: String]()) { found, row in found["\(row.key)".lowercased()] = "\(row.value)" }
        take()?.resume(returning: .init(status: answer?.statusCode ?? 0, headers: headers, pieces: pieces))
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        size += data.count
        if size > cap { dataTask.cancel() } else { feed.yield(data) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        var problem: (any Error)? = error == nil ? nil : HTTP.NoAnswer()
        if (error as? URLError)?.code == .cancelled, size <= cap { problem = CancellationError() }
        take()?.resume(throwing: problem ?? HTTP.NoAnswer())
        feed.finish(throwing: problem)
    }
}
