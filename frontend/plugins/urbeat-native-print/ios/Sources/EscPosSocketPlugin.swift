import Capacitor
import Foundation
import Network

/**
 Raw ESC/POS over TCP from the phone itself.

 The browser cannot open a socket, so the WebApi path sends the bytes from the server — which only
 works when the printer sits on the API's network. A phone on the store's Wi-Fi can talk to the
 printer directly, and this plugin is that path for iOS (the Android twin lives in
 `android/src/main/java/com/urbeat/nativeprint/EscPosSocketPlugin.java`).

 A write to port 9100 is not acknowledged by the printer: `NWConnection.send` completing without an
 error is the only success signal there is, and it is what this plugin reports.
 */
@objc(EscPosSocketPlugin)
public class EscPosSocketPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "EscPosSocketPlugin"
    public let jsName = "EscPosSocket"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise)
    ]

    static let defaultConnectTimeoutMs = 4000
    static let defaultWriteTimeoutMs = 10000
    static let maxTimeoutMs = 60000

    /// Hostname or IPv4 literal; the target is validated here because `NWEndpoint.Host` accepts more.
    private static let hostPattern = "^[A-Za-z0-9]([A-Za-z0-9.\\-]{0,252})$"

    /**
     A `NWConnection` reports its state to a handler, not to the session object, and every handler
     holds its session weakly — so a session nobody else owns deallocates as soon as `start` returns
     and the call is never answered. This table is the owner, and the session removes itself once it
     answers. A session still in flight when the bridge goes away dies with the table, which cancels
     its connection.
     */
    private let sessionsLock = NSLock()
    private var sessions: [ObjectIdentifier: EscPosSocketSession] = [:]

    /// Confirms the printer answers on that port, without sending a byte.
    @objc func ping(_ call: CAPPluginCall) {
        guard let target = Self.target(call) else { return }

        start(
            host: target.host,
            port: target.port,
            payload: nil,
            connectTimeoutMs: Self.timeout(call, "connectTimeoutMs", fallback: Self.defaultConnectTimeoutMs),
            writeTimeoutMs: Self.defaultWriteTimeoutMs
        ) { result in
            switch result {
            case .success:
                call.resolve(["reachable": true])
            default:
                Self.reject(call, result)
            }
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let target = Self.target(call) else { return }

        guard let base64 = call.getString("base64Data"),
              let payload = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
            return call.reject("The payload is not valid base64", "INVALID_DATA")
        }
        guard !payload.isEmpty else {
            return call.reject("The payload is empty", "INVALID_DATA")
        }

        start(
            host: target.host,
            port: target.port,
            payload: payload,
            connectTimeoutMs: Self.timeout(call, "connectTimeoutMs", fallback: Self.defaultConnectTimeoutMs),
            writeTimeoutMs: Self.timeout(call, "writeTimeoutMs", fallback: Self.defaultWriteTimeoutMs)
        ) { result in
            switch result {
            case .success(let bytes):
                call.resolve(["bytes": bytes])
            default:
                Self.reject(call, result)
            }
        }
    }

    private func start(
        host: String,
        port: UInt16,
        payload: Data?,
        connectTimeoutMs: Int,
        writeTimeoutMs: Int,
        completion: @escaping (Result<Int, EscPosSocketFailure>) -> Void
    ) {
        let session = EscPosSocketSession()
        let key = ObjectIdentifier(session)

        // Registered before `run`: a rejected port answers inside it, and the closure below must
        // find the entry it is about to remove.
        sessionsLock.lock()
        sessions[key] = session
        sessionsLock.unlock()

        session.run(
            host: host,
            port: port,
            payload: payload,
            connectTimeoutMs: connectTimeoutMs,
            writeTimeoutMs: writeTimeoutMs
        ) { [weak self] result in
            self?.forget(key)
            completion(result)
        }
    }

    private func forget(_ key: ObjectIdentifier) {
        sessionsLock.lock()
        sessions.removeValue(forKey: key)
        sessionsLock.unlock()
    }

    private static func reject(_ call: CAPPluginCall, _ result: Result<Int, EscPosSocketFailure>) {
        guard case .failure(let failure) = result else { return }

        switch failure {
        case .connectTimeout:
            call.reject("Timed out connecting to the printer", "CONNECT_TIMEOUT")
        case .connectFailed(let reason):
            call.reject("Could not connect to the printer: \(reason)", "CONNECT_FAILED")
        case .writeTimeout:
            call.reject("The printer stopped accepting data", "WRITE_TIMEOUT")
        case .writeFailed(let reason):
            call.reject("Writing to the printer failed: \(reason)", "WRITE_FAILED")
        }
    }

    /// The address the seller typed; a blank one would otherwise connect to the local device.
    private static func target(_ call: CAPPluginCall) -> (host: String, port: UInt16)? {
        let host = (call.getString("host") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty,
              host.range(of: hostPattern, options: .regularExpression) != nil else {
            call.reject("Invalid printer host: \(host)", "INVALID_HOST")
            return nil
        }

        guard let port = call.getInt("port"), port >= 1, port <= 65535,
              let endpointPort = UInt16(exactly: port) else {
            call.reject("Invalid printer port", "INVALID_PORT")
            return nil
        }

        return (host, endpointPort)
    }

    private static func timeout(_ call: CAPPluginCall, _ key: String, fallback: Int) -> Int {
        guard let value = call.getInt(key), value > 0, value <= maxTimeoutMs else { return fallback }
        return value
    }
}

private enum EscPosSocketFailure {
    case connectTimeout
    case connectFailed(String)
    case writeTimeout
    case writeFailed(String)
}

/**
 One connection, one payload. `NWConnection` reports state asynchronously on the serial queue it
 was started on, so every field below is touched from that queue only and no lock is needed.

 A socket that never answers cannot be interrupted, but it can be abandoned: the timers cancel the
 connection, which unblocks whatever was waiting on it, so the seller hears back in seconds instead
 of watching a spinner forever.
 */
private final class EscPosSocketSession {
    private let queue = DispatchQueue(label: "com.urbeat.escpos.socket")
    private var connection: NWConnection?
    private var completion: ((Result<Int, EscPosSocketFailure>) -> Void)?
    private var finished = false
    private var ready = false
    private var writeTimer: DispatchWorkItem?

    func run(
        host: String,
        port: UInt16,
        payload: Data?,
        connectTimeoutMs: Int,
        writeTimeoutMs: Int,
        completion: @escaping (Result<Int, EscPosSocketFailure>) -> Void
    ) {
        self.completion = completion

        guard let endpointPort = NWEndpoint.Port(rawValue: port) else {
            return finish(.failure(.connectFailed("invalid port")))
        }

        let connection = NWConnection(host: NWEndpoint.Host(host), port: endpointPort, using: .tcp)
        self.connection = connection

        connection.stateUpdateHandler = { [weak self] state in
            guard let self, !self.finished else { return }

            switch state {
            case .ready:
                self.ready = true
                if let payload {
                    self.write(payload, timeoutMs: writeTimeoutMs)
                } else {
                    self.finish(.success(0))
                }
            case .failed(let error):
                self.finish(.failure(self.ready ? .writeFailed(error.localizedDescription)
                                                 : .connectFailed(error.localizedDescription)))
            case .cancelled:
                // Cancel comes from `finish`, which has already answered the call.
                break
            case .setup, .preparing, .waiting:
                // `.waiting` is what iOS reports while the Local Network prompt is on screen; the
                // connect timer below is what ends that wait.
                break
            @unknown default:
                break
            }
        }

        queue.asyncAfter(deadline: .now() + .milliseconds(connectTimeoutMs)) { [weak self] in
            guard let self, !self.finished, !self.ready else { return }
            self.finish(.failure(.connectTimeout))
        }

        connection.start(queue: queue)
    }

    private func write(_ payload: Data, timeoutMs: Int) {
        let timer = DispatchWorkItem { [weak self] in
            self?.finish(.failure(.writeTimeout))
        }
        writeTimer = timer
        queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: timer)

        connection?.send(content: payload, completion: .contentProcessed { [weak self] error in
            guard let self, !self.finished else { return }

            if let error {
                self.finish(.failure(.writeFailed(error.localizedDescription)))
            } else {
                self.finish(.success(payload.count))
            }
        })
    }

    /// Answers the call exactly once and drops every closure, so the plugin's table can let go.
    private func finish(_ result: Result<Int, EscPosSocketFailure>) {
        guard !finished else { return }
        finished = true

        writeTimer?.cancel()
        writeTimer = nil
        connection?.stateUpdateHandler = nil
        connection?.cancel()
        connection = nil

        let answer = completion
        completion = nil
        answer?(result)
    }
}
