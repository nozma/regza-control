import Foundation

// Launch Services gives local-network consent a dedicated app identity.
let arguments = Array(CommandLine.arguments.dropFirst())
guard let action = arguments.first, ["status", "power", "volume", "mute", "input", "key"].contains(action),
      arguments.count == (action == "status" ? 1 : 2) else { exit(1) }

let command = Process()
command.executableURL = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/REGZA Control/bin/regza")
command.arguments = arguments
command.standardInput = FileHandle.nullDevice
command.standardError = FileHandle.nullDevice
let output = Pipe()
command.standardOutput = output
do {
    try command.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    command.waitUntilExit()
    guard data.count <= 4096 else { exit(1) }
    if command.terminationStatus == 1 {
        // Keep the responsible app alive long enough for a first-run network prompt.
        if String(decoding: data, as: UTF8.self).contains("network_unavailable") {
            Thread.sleep(forTimeInterval: 6)
        }
    }
    var reply = Data("\(command.terminationStatus)\n".utf8)
    reply.append(data)
    FileHandle.standardOutput.write(reply)
} catch {
    exit(1)
}
