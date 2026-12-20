import AppKit
import Security

// Only private pipes carry the setup code and the long-term credentials.
guard CommandLine.arguments.count == 2, isatty(STDOUT_FILENO) == 0 else { exit(1) }
let item: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "regza-control.homekit",
    kSecAttrAccount as String: "television"
]

switch CommandLine.arguments[1] {
case "read":
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { exit(2) }
    guard status == errSecSuccess, let data = result as? Data else { exit(1) }
    FileHandle.standardOutput.write(data)
case "add":
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard !data.isEmpty, data.count < 8192 else { exit(1) }
    var attributes = item
    attributes[kSecValueData as String] = data
    attributes[kSecAttrLabel as String] = "REGZA Control (HomeKit)"
    guard SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess else { exit(1) }
case "pin":
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let alert = NSAlert()
    alert.messageText = "REGZA をペアリング"
    alert.informativeText = "テレビに表示された HomeKit の8桁のコードを入力してください。コード自体は保存されません。"
    let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
    alert.accessoryView = field
    alert.addButton(withTitle: "接続")
    alert.addButton(withTitle: "キャンセル").keyEquivalent = "\u{1b}"
    alert.window.initialFirstResponder = field
    app.activate(ignoringOtherApps: true)
    guard alert.runModal() == .alertFirstButtonReturn else { exit(3) }
    FileHandle.standardOutput.write(Data(field.stringValue.utf8))
default:
    exit(1)
}
