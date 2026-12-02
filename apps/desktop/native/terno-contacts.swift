// Plan 328: Terno's reader of the Mac's Contacts, Resources/bin/terno-contacts. Main runs it (never the backend), so
// macOS asks for, and credits, Terno. It uses CNContactStore only, reads only each contact's email addresses and
// thumbnail (never names, phones or notes), and makes no network request.
//
//   terno-contacts status      the authorization: notDetermined, denied, restricted or authorized
//   terno-contacts request     asks for access (macOS shows its prompt once), then prints the authorization
//   terno-contacts list [--max-photos N] [--max-bytes N] [--max-photo N]
//                              one JSON line per contact that has an address and a thumbnail, newest first:
//                              {"emails":[…],"image":"<base64>"}; a larger thumbnail is skipped, and the listing
//                              stops at either bound. Exits 3, printing nothing, without access.
//   terno-contacts watch       prints "ready" once it listens, then "changed" on each change in Contacts; exits when
//                              its stdin closes (main went)
import Contacts
import Foundation

func authorization() -> String {
  switch CNContactStore.authorizationStatus(for: .contacts) {
  case .notDetermined: return "notDetermined"
  case .restricted: return "restricted"
  case .denied: return "denied"
  case .authorized: return "authorized"
  // a newer status (limited access) is no full access: Terno shows initials
  @unknown default: return "denied"
  }
}

func line(_ text: String) {
  FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
}

func option(_ name: String, _ fallback: Int) -> Int {
  let args = CommandLine.arguments
  guard let at = args.firstIndex(of: name), at + 1 < args.count, let n = Int(args[at + 1]), n > 0 else { return fallback }
  return n
}

func list() -> Int32 {
  guard authorization() == "authorized" else { return 3 }
  let maxPhotos = option("--max-photos", 2000)
  let maxBytes = option("--max-bytes", 16 * 1024 * 1024)
  let maxPhoto = option("--max-photo", 64 * 1024)
  let store = CNContactStore()
  // first the cheap pass: who has an address and a picture, in the store's order (oldest first, in practice)
  var ids: [String] = []
  let scan = CNContactFetchRequest(keysToFetch: [CNContactEmailAddressesKey as CNKeyDescriptor, CNContactImageDataAvailableKey as CNKeyDescriptor])
  do {
    try store.enumerateContacts(with: scan) { contact, _ in
      if contact.imageDataAvailable && !contact.emailAddresses.isEmpty { ids.append(contact.identifier) }
    }
  } catch {
    return 4
  }
  // then the thumbnails, the newest contacts first, a hundred at a time, until a bound is reached
  ids.reverse()
  var photos = 0
  var bytes = 0
  var at = 0
  let keys = [CNContactEmailAddressesKey as CNKeyDescriptor, CNContactThumbnailImageDataKey as CNKeyDescriptor]
  while at < ids.count && photos < maxPhotos {
    let batch = Array(ids[at..<min(at + 100, ids.count)])
    at += batch.count
    guard let found = try? store.unifiedContacts(matching: CNContact.predicateForContacts(withIdentifiers: batch), keysToFetch: keys) else { continue }
    var byId: [String: CNContact] = [:]
    for contact in found { byId[contact.identifier] = contact }
    for id in batch {
      guard let contact = byId[id], let image = contact.thumbnailImageData, !image.isEmpty, image.count <= maxPhoto else { continue }
      if bytes + image.count > maxBytes { return 0 }
      let emails = contact.emailAddresses.map { String($0.value) }
      let object: [String: Any] = ["emails": emails, "image": image.base64EncodedString()]
      guard let json = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) else { continue }
      FileHandle.standardOutput.write(json)
      FileHandle.standardOutput.write("\n".data(using: .utf8)!)
      photos += 1
      bytes += image.count
      if photos >= maxPhotos { break }
    }
  }
  return 0
}

func request() -> Int32 {
  let done = DispatchSemaphore(value: 0)
  CNContactStore().requestAccess(for: .contacts) { _, _ in done.signal() }
  done.wait()
  line(authorization())
  return 0
}

func watch() -> Never {
  let store = CNContactStore()
  // the store is used once, so this process hears of changes made elsewhere
  _ = try? store.containers(matching: nil)
  let observer = NotificationCenter.default.addObserver(forName: .CNContactStoreDidChange, object: nil, queue: nil) { _ in
    line("changed")
  }
  // listening now: main lets a listing go ahead only after this, so no change falls between the two
  line("ready")
  // main closes stdin when it stops watching or quits: never outlives it
  DispatchQueue.global(qos: .utility).async {
    while !FileHandle.standardInput.availableData.isEmpty {}
    NotificationCenter.default.removeObserver(observer)
    exit(0)
  }
  withExtendedLifetime(store) { RunLoop.main.run() }
  exit(0)
}

let command = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
switch command {
case "status":
  line(authorization())
  exit(0)
case "request":
  exit(request())
case "list":
  exit(list())
case "watch":
  watch()
default:
  FileHandle.standardError.write("usage: terno-contacts status | request | list | watch\n".data(using: .utf8)!)
  exit(64)
}
