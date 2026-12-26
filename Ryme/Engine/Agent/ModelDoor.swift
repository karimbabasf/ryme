import Foundation

/// The way to the model and back. Whoever implements it has made sure that nobody on the way can read what is asked or
/// answered, and that it is the model it says it is. There is no way to ask in the open: without that proof it throws.
protocol ModelDoor: Sendable {
    /// Gets the proof ready, so the first question doesn't wait for it.
    func warmUp() async
    /// Words come as they are written. A call comes only once the whole answer has been checked to its end.
    func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error>
}

struct ModelAsk: Equatable, Sendable {
    var messages: [ModelMessage]
    var tools: [ToolSpec] = []
    /// Off for a second try, when the first one was all thinking and no answer.
    var thinks = true
}

struct ModelMessage: Equatable, Sendable {
    enum Role: String, Sendable { case system, user, assistant, tool }

    let role: Role
    var text: String
    var calls: [ModelCall] = []
    /// The call this answers, for a tool.
    var callID: String?
}

struct ModelCall: Equatable, Sendable {
    let id: String, name: String
    /// JSON, as the model wrote it.
    let arguments: String
}

enum ModelPiece: Equatable, Sendable {
    case text(String)
    case call(ModelCall)
}

enum DoorProblem: Error, Equatable {
    case offline
    case busy
    case dailyLimit(until: Date)
    /// The proof did not hold, or an answer did not fit it. Nothing more is sent.
    case notPrivate
}

/// A tool as the model sees it.
struct ToolSpec: Equatable, Sendable {
    let name: String, description: String
    /// JSON Schema.
    let parameters: JSON

    var json: JSON { ["type": "function", "function": ["name": .string(name), "description": .string(description), "parameters": parameters]] }
}
