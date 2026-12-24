import Foundation
import CoreGraphics
import ImageCaptureCore

// MARK: - PTP container helpers

enum PTPError: LocalizedError {
    case noCamera
    case noSession
    case response(UInt16)
    case shortData(UInt16)
    case slotSwitch(wanted: Int, got: Int)

    var errorDescription: String? {
        switch self {
        case .noCamera: return "No camera is connected."
        case .noSession: return "The camera session isn't open yet."
        case .response(let code): return String(format: "Camera answered with PTP code 0x%04X.", code)
        case .shortData(let prop): return String(format: "Camera sent too little data for property 0x%04X.", prop)
        case .slotSwitch(let wanted, let got): return "Asked the camera for C\(wanted) but it stayed on \(got)."
        }
    }
}

enum PTP {
    static let getDevicePropValue: UInt16 = 0x1015
    static let setDevicePropValue: UInt16 = 0x1016
    static let responseOK: UInt16 = 0x2001

    /// Command container: u32 length, u16 type (1 = command), u16 opcode, u32 transaction id, u32 params. Little-endian.
    static func command(_ opcode: UInt16, transactionID: UInt32, params: [UInt32]) -> Data {
        var d = Data()
        d.appendLE(UInt32(12 + 4 * params.count))
        d.appendLE(UInt16(1))
        d.appendLE(opcode)
        d.appendLE(transactionID)
        for p in params { d.appendLE(p) }
        return d
    }

    struct Header {
        let length: Int
        let type: UInt16
        let code: UInt16
    }

    /// Returns the header if `data` looks like a full PTP container.
    static func header(of data: Data) -> Header? {
        let b = [UInt8](data)
        guard b.count >= 12 else { return nil }
        let length = Int(b.u32(at: 0))
        let type = b.u16(at: 4)
        guard length >= 12, length <= b.count, (1...4).contains(type) else { return nil }
        return Header(length: length, type: type, code: b.u16(at: 6))
    }
}

extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ value: T) {
        var v = value.littleEndian
        Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) }
    }

    var hexPreview: String {
        prefix(24).map { String(format: "%02X", $0) }.joined(separator: " ") + (count > 24 ? " …" : "")
    }
}

extension Array where Element == UInt8 {
    func u16(at i: Int) -> UInt16 {
        UInt16(self[i]) | (UInt16(self[i + 1]) << 8)
    }

    func u32(at i: Int) -> UInt32 {
        UInt32(self[i]) | (UInt32(self[i + 1]) << 8) | (UInt32(self[i + 2]) << 16) | (UInt32(self[i + 3]) << 24)
    }
}

// MARK: - Fujifilm custom-slot properties

enum FujiProp {
    static let slotSelector: UInt16 = 0xD18C
    static let name: UInt16 = 0xD18D
    static let dynamicRange: UInt16 = 0xD190
    static let dRangePriority: UInt16 = 0xD191
    static let filmSimulation: UInt16 = 0xD192
    static let monoWC: UInt16 = 0xD193
    static let monoMG: UInt16 = 0xD194
    static let grain: UInt16 = 0xD195
    static let colorChrome: UInt16 = 0xD196
    static let colorChromeBlue: UInt16 = 0xD197
    static let smoothSkin: UInt16 = 0xD198
    static let whiteBalance: UInt16 = 0xD199
    static let wbShiftRed: UInt16 = 0xD19A
    static let wbShiftBlue: UInt16 = 0xD19B
    static let kelvin: UInt16 = 0xD19C
    static let highlight: UInt16 = 0xD19D
    static let shadow: UInt16 = 0xD19E
    static let color: UInt16 = 0xD19F
    static let sharpness: UInt16 = 0xD1A0
    static let highISONR: UInt16 = 0xD1A1
    static let clarity: UInt16 = 0xD1A2

    /// Every 16-bit slot property, read in this order.
    static let numeric: [UInt16] = (0xD190...0xD1A2).map { UInt16($0) }
}

struct SlotRecipe: Identifiable, Hashable {
    let slot: Int
    var name: String
    var values: [UInt16: UInt16]

    var id: Int { slot }

    func signed(_ prop: UInt16) -> Int? {
        values[prop].map { Int(Int16(bitPattern: $0)) }
    }

    static let filmSimNames: [Int: String] = [
        1: "Provia", 2: "Velvia", 3: "Astia", 4: "Pro Neg. Hi", 5: "Pro Neg. Std",
        6: "Monochrome", 7: "Monochrome + Ye", 8: "Monochrome + R", 9: "Monochrome + G",
        10: "Sepia", 11: "Classic Chrome", 12: "Acros", 13: "Acros + Ye", 14: "Acros + R",
        15: "Acros + G", 16: "Eterna", 17: "Classic Neg.", 18: "Eterna Bleach Bypass",
        19: "Nostalgic Neg.", 20: "Reala Ace",
    ]

    var filmSimulation: String {
        guard let v = signed(FujiProp.filmSimulation) else { return "Unknown" }
        return Self.filmSimNames[v] ?? "Film sim \(v)"
    }

    var isMonochrome: Bool {
        guard let v = signed(FujiProp.filmSimulation) else { return false }
        return [6, 7, 8, 9, 12, 13, 14, 15].contains(v)
    }

    var dynamicRange: String {
        guard let v = signed(FujiProp.dynamicRange) else { return "–" }
        return v == -1 ? "DR-Auto" : "DR\(v)"
    }

    var dRangePriority: String {
        guard let v = signed(FujiProp.dRangePriority) else { return "–" }
        return v == 0 ? "Off" : "Value \(v)"
    }

    var grain: String {
        guard let v = signed(FujiProp.grain) else { return "–" }
        return v == 6 ? "Off" : "Value \(v)"
    }

    static func offWeakStrong(_ v: Int?) -> String {
        switch v {
        case 1: return "Off"
        case 2: return "Weak"
        case 3: return "Strong"
        case .some(let x): return "Value \(x)"
        case .none: return "–"
        }
    }

    var whiteBalance: String {
        guard let raw = values[FujiProp.whiteBalance] else { return "–" }
        let name: String
        switch raw {
        case 2: name = "Auto"
        case 4: name = "Daylight"
        case 0x8021: name = "Auto (Ambience)"
        default: name = String(format: "WB 0x%04X", raw)
        }
        let r = signed(FujiProp.wbShiftRed) ?? 0
        let b = signed(FujiProp.wbShiftBlue) ?? 0
        return "\(name), \(Self.signedText(r)) Red & \(Self.signedText(b)) Blue"
    }

    /// Mapping taken from Fujifilm's SDK constants; only 0x2000 (0) and 0x8000 (−4) were confirmed on the X-E5.
    static let noiseReduction: [UInt16: Int] = [
        0x0000: 2, 0x1000: 1, 0x2000: 0, 0x3000: -1, 0x4000: -2,
        0x5000: 4, 0x6000: 3, 0x7000: -3, 0x8000: -4,
    ]

    var highISONR: String {
        guard let raw = values[FujiProp.highISONR] else { return "–" }
        guard let v = Self.noiseReduction[raw] else { return String(format: "0x%04X", raw) }
        // Only 0x2000 and 0x8000 are confirmed on the X-E5; show the raw code for the rest.
        if raw == 0x2000 || raw == 0x8000 { return Self.signedText(v) }
        return Self.signedText(v) + String(format: " (0x%04X, unconfirmed)", raw)
    }

    func tenths(_ prop: UInt16) -> String {
        guard let v = signed(prop) else { return "–" }
        let d = Double(v) / 10
        if v == 0 { return "0" }
        return v % 10 == 0 ? String(format: "%+.0f", d) : String(format: "%+.1f", d)
    }

    static func signedText(_ v: Int) -> String {
        v == 0 ? "0" : String(format: "%+d", v)
    }

    /// One-line summary for the list row.
    var summary: String {
        "\(dynamicRange) · \(whiteBalance) · H \(tenths(FujiProp.highlight)) S \(tenths(FujiProp.shadow))"
    }

    /// Every setting, labelled like the camera menu.
    var settings: [(label: String, value: String)] {
        typealias Row = (label: String, value: String)
        var rows: [Row] = [("Film Simulation", filmSimulation)]
        if isMonochrome {
            let wc: Int = signed(FujiProp.monoWC) ?? 0
            let mg: Int = signed(FujiProp.monoMG) ?? 0
            rows.append(("Monochromatic Color WC", Self.signedText(wc)))
            rows.append(("Monochromatic Color MG", Self.signedText(mg)))
        }
        let chrome: String = Self.offWeakStrong(signed(FujiProp.colorChrome))
        let chromeBlue: String = Self.offWeakStrong(signed(FujiProp.colorChromeBlue))
        let smoothSkin: String = Self.offWeakStrong(signed(FujiProp.smoothSkin))
        var kelvin = "–"
        if let k = signed(FujiProp.kelvin) { kelvin = "\(k)K" }
        let more: [Row] = [
            ("Grain Effect", grain),
            ("Color Chrome Effect", chrome),
            ("Color Chrome FX Blue", chromeBlue),
            ("Smooth Skin Effect", smoothSkin),
            ("White Balance", whiteBalance),
            ("Kelvin", kelvin),
            ("Dynamic Range", dynamicRange),
            ("D-Range Priority", dRangePriority),
            ("Highlight", tenths(FujiProp.highlight)),
            ("Shadow", tenths(FujiProp.shadow)),
            ("Color", tenths(FujiProp.color)),
            ("Sharpness", tenths(FujiProp.sharpness)),
            ("High ISO NR", highISONR),
            ("Clarity", tenths(FujiProp.clarity)),
        ]
        return rows + more
    }
}

// MARK: - Camera manager (ImageCaptureCore)

final class CameraManager: NSObject, ObservableObject {
    enum Status: Equatable {
        case idle
        case searching
        case connecting(String)
        case ready(String)
        case reading(Int)
        case failed(String)
    }

    @Published var status: Status = .idle
    @Published var slots: [SlotRecipe] = []
    @Published var log: [String] = []

    private let browser = ICDeviceBrowser()
    private var camera: ICCameraDevice?
    private var transactionID: UInt32 = 1
    private let lock = NSLock()

    /// True whenever a read can start: a session is open and no read is running (also after a failed read).
    var isReady: Bool {
        if case .reading = status { return false }
        return camera?.hasOpenSession == true
    }

    // MARK: Browsing

    func start() {
        guard !browser.isBrowsing else { return }
        browser.delegate = self
        setStatus(.searching)
        browser.requestContentsAuthorization { [weak self] contents in
            self?.note("Contents authorization: \(contents.rawValue)")
            self?.browser.requestControlAuthorization { control in
                self?.note("Control authorization: \(control.rawValue)")
                DispatchQueue.main.async { self?.browser.start() }
            }
        }
    }

    private func connect(_ device: ICCameraDevice) {
        camera = device
        device.delegate = self
        let label = device.name ?? "Camera"
        note(String(format: "Found %@ (VID %04X PID %04X, %@)", label,
                    device.usbVendorID, device.usbProductID, device.transportType ?? "?"))
        setStatus(.connecting(label))
        device.requestOpenSession(options: nil) { [weak self] error in
            if let error {
                self?.note("Open session failed: \(error.localizedDescription)")
                self?.setStatus(.failed(error.localizedDescription))
            }
        }
    }

    // MARK: PTP transport

    private func nextTransactionID() -> UInt32 {
        lock.lock(); defer { lock.unlock() }
        transactionID += 1
        return transactionID
    }

    /// Sends one PTP command and returns the data-phase payload (without a container header).
    private func send(_ opcode: UInt16, params: [UInt32], outData: Data? = nil) async throws -> Data {
        guard let camera else { throw PTPError.noCamera }
        guard camera.hasOpenSession else { throw PTPError.noSession }
        let command = PTP.command(opcode, transactionID: nextTransactionID(), params: params)

        let opText = String(format: "0x%04X(%@)", opcode, params.map { String(format: "%X", $0) }.joined(separator: ","))

        // ImageCaptureCore calls the completion "on the calling thread", which needs a run loop,
        // so the request is always issued from the main thread.
        let (first, second): (Data, Data) = try await withCheckedThrowingContinuation { cont in
            DispatchQueue.main.async {
                camera.requestSendPTPCommand(command, outData: outData) { a, b, error in
                    if let error {
                        cont.resume(throwing: error)
                    } else {
                        cont.resume(returning: (a, b))
                    }
                }
            }
        }
        note("\(opText) A[\(first.count)] \(first.hexPreview) | B[\(second.count)] \(second.hexPreview)")

        // Apple documents the two blobs only as "response" and "data". Accept either order and
        // either form (full container or bare payload) so the first real device run tells us which.
        let blobs = [first, second]
        let headers = blobs.map(PTP.header(of:))
        if let resp = headers.compactMap({ $0 }).first(where: { $0.type == 3 }), resp.code != PTP.responseOK {
            note(String(format: "%@ → response 0x%04X", opText, resp.code))
            throw PTPError.response(resp.code)
        }
        for (blob, header) in zip(blobs, headers) where header?.type == 2 {
            return Data(blob[blob.startIndex + 12 ..< blob.startIndex + header!.length])
        }
        for (blob, header) in zip(blobs, headers) where header == nil && !blob.isEmpty {
            return blob
        }
        return Data()
    }

    private func getProp(_ prop: UInt16) async throws -> Data {
        try await send(PTP.getDevicePropValue, params: [UInt32(prop)])
    }

    private func getU16(_ prop: UInt16) async throws -> UInt16 {
        let bytes = [UInt8](try await getProp(prop))
        guard bytes.count >= 2 else { throw PTPError.shortData(prop) }
        return bytes.u16(at: 0)
    }

    private func setU16(_ prop: UInt16, _ value: UInt16) async throws {
        var payload = Data()
        payload.appendLE(value)
        _ = try await send(PTP.setDevicePropValue, params: [UInt32(prop)], outData: payload)
    }

    /// PTP string: u8 character count (including the terminating null), then UTF-16LE.
    private func getString(_ prop: UInt16) async throws -> String {
        let bytes = [UInt8](try await getProp(prop))
        guard let count = bytes.first, count > 0 else { return "" }
        var units: [UInt16] = []
        var i = 1
        while units.count < Int(count), i + 1 < bytes.count {
            units.append(bytes.u16(at: i))
            i += 2
        }
        while units.last == 0 { units.removeLast() }
        return String(decoding: units, as: UTF16.self)
    }

    // MARK: Reading C1–C7

    func readSlots() async {
        guard let camera else { setStatus(.failed(PTPError.noCamera.localizedDescription)); return }
        let label = camera.name ?? "Camera"
        var result: [SlotRecipe] = []
        do {
            let original = try await getU16(FujiProp.slotSelector)
            note("Current slot selector: \(original)")
            var readError: Error?
            do {
                for slot in 1...7 {
                    setStatus(.reading(slot))
                    try await setU16(FujiProp.slotSelector, UInt16(slot))
                    // Read the selector back so a silently ignored switch can't produce seven copies of one slot.
                    let active = try await getU16(FujiProp.slotSelector)
                    guard active == UInt16(slot) else { throw PTPError.slotSwitch(wanted: slot, got: Int(active)) }
                    let name = try await getString(FujiProp.name)
                    var values: [UInt16: UInt16] = [:]
                    for prop in FujiProp.numeric {
                        values[prop] = try await getU16(prop)
                    }
                    result.append(SlotRecipe(slot: slot, name: name, values: values))
                }
            } catch {
                readError = error
            }
            // Swift's `defer` can't await, so restore here on every path before rethrowing.
            do {
                try await setU16(FujiProp.slotSelector, original)
                note("Restored slot selector to \(original)")
            } catch {
                note("Could not restore slot selector: \(error.localizedDescription)")
            }
            if let readError { throw readError }
            let finished = result
            await MainActor.run { self.slots = finished }
            setStatus(.ready(label))
        } catch {
            let partial = result
            await MainActor.run { if !partial.isEmpty { self.slots = partial } }
            note("Read failed: \(error.localizedDescription)")
            setStatus(.failed(error.localizedDescription))
        }
    }

    // MARK: UI state helpers

    private func setStatus(_ s: Status) {
        DispatchQueue.main.async { self.status = s }
    }

    private func note(_ line: String) {
        DispatchQueue.main.async {
            self.log.append(line)
            if self.log.count > 400 { self.log.removeFirst(self.log.count - 400) }
        }
    }
}

// MARK: - ICDeviceBrowserDelegate

extension CameraManager: ICDeviceBrowserDelegate {
    func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        guard camera == nil, let cam = device as? ICCameraDevice else { return }
        connect(cam)
    }

    func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        guard device === camera else { return }
        camera = nil
        note("Camera disconnected")
        setStatus(.searching)
    }
}

// MARK: - ICCameraDeviceDelegate (all required methods; only the session ones matter here)

extension CameraManager: ICCameraDeviceDelegate {
    func device(_ device: ICDevice, didOpenSessionWithError error: Error?) {
        if let error {
            note("Session error: \(error.localizedDescription)")
            setStatus(.failed(error.localizedDescription))
        } else {
            note("Session open")
            setStatus(.ready(device.name ?? "Camera"))
        }
    }

    func device(_ device: ICDevice, didCloseSessionWithError error: Error?) {
        note("Session closed")
    }

    func didRemove(_ device: ICDevice) {
        guard device === camera else { return }
        camera = nil
        setStatus(.searching)
    }

    func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {
        note("Content catalog ready")
    }

    func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {}
    func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
    func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: Error?) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: Error?) {}
    func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
    func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {
        note("PTP event: \(eventData.hexPreview)")
    }
    func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
    func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}
}
