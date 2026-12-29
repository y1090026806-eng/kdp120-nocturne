import Foundation
import UIKit
import CoreMIDI
import CoreAudioKit

struct MIDIPortInfo: Equatable {
    let id: String
    let endpoint: MIDIEndpointRef
    let name: String
    let manufacturer: String

    func toDictionary() -> [String: String] {
        return [
            "id": id,
            "name": name,
            "manufacturer": manufacturer
        ]
    }
}

final class CoreMIDIManager: NSObject {
    var onPortsChanged: (([MIDIPortInfo]) -> Void)?
    var onMIDIData: ((String, [UInt8]) -> Void)?

    private var midiClient: MIDIClientRef = 0
    private var inputPort: MIDIPortRef = 0
    private var connectedEndpoints = Set<MIDIEndpointRef>()
    private var currentPorts: [MIDIPortInfo] = []
    private var pollTimer: Timer?
    private weak var activePairingNav: UINavigationController?

    override init() {
        super.init()
        setupCoreMIDI()
        startPolling()
    }

    deinit {
        pollTimer?.invalidate()
        if inputPort != 0 {
            MIDIPortDispose(inputPort)
        }
        if midiClient != 0 {
            MIDIClientDispose(midiClient)
        }
    }

    private func setupCoreMIDI() {
        let clientStatus = MIDIClientCreateWithBlock("NocturneKDP120Client" as CFString, &midiClient) { [weak self] _ in
            DispatchQueue.main.async {
                self?.refreshSources(forceNotify: false)
            }
        }
        guard clientStatus == noErr else { return }

        let portStatus = MIDIInputPortCreateWithProtocol(
            midiClient,
            "NocturneKDP120Input" as CFString,
            ._1_0,
            &inputPort
        ) { [weak self] eventListPtr, srcConnRefCon in
            self?.handleEventList(eventListPtr, srcConnRefCon: srcConnRefCon)
        }
        guard portStatus == noErr else { return }

        refreshSources(forceNotify: true)
    }

    private func startPolling() {
        pollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            self?.refreshSources(forceNotify: false)
        }
    }

    func currentPortDictionaries() -> [[String: String]] {
        return currentPorts.map { $0.toDictionary() }
    }

    func refreshSources(forceNotify: Bool) {
        guard inputPort != 0 else {
            if forceNotify {
                onPortsChanged?([])
            }
            return
        }

        let count = MIDIGetNumberOfSources()
        var activeSet = Set<MIDIEndpointRef>()
        var nextPorts: [MIDIPortInfo] = []

        for idx in 0..<count {
            let src = MIDIGetSource(idx)
            guard src != 0 else { continue }

            if isEndpointOffline(src) {
                continue
            }

            let name = readStringProperty(src, kMIDIPropertyDisplayName)
                ?? readStringProperty(src, kMIDIPropertyName)
                ?? "MIDI 端口 \(idx + 1)"
            let manufacturer = readStringProperty(src, kMIDIPropertyManufacturer) ?? ""

            // Ignore virtual network session placeholder when completely unnamed/unused if needed,
            // but keep Bluetooth & hardware MIDI sources intact.
            activeSet.insert(src)
            let portId = "coremidi-\(UInt(src))"
            nextPorts.append(MIDIPortInfo(id: portId, endpoint: src, name: name, manufacturer: manufacturer))

            if !connectedEndpoints.contains(src) {
                let refCon = UnsafeMutableRawPointer(bitPattern: UInt(src))
                let err = MIDIPortConnectSource(inputPort, src, refCon)
                if err == noErr {
                    connectedEndpoints.insert(src)
                }
            }
        }

        let removed = connectedEndpoints.subtracting(activeSet)
        for oldSrc in removed {
            MIDIPortDisconnectSource(inputPort, oldSrc)
            connectedEndpoints.remove(oldSrc)
        }

        if forceNotify || nextPorts != currentPorts {
            currentPorts = nextPorts
            onPortsChanged?(nextPorts)
        }
    }

    private func isEndpointOffline(_ endpoint: MIDIEndpointRef) -> Bool {
        var offline: Int32 = 0
        let status = MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyOffline, &offline)
        return status == noErr && offline != 0
    }

    private func readStringProperty(_ obj: MIDIObjectRef, _ property: CFString) -> String? {
        var unmanaged: Unmanaged<CFString>?
        let status = MIDIObjectGetStringProperty(obj, property, &unmanaged)
        guard status == noErr, let cfStr = unmanaged?.takeRetainedValue() else {
            return nil
        }
        let trimmed = (cfStr as String).trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    private func handleEventList(_ eventListPtr: UnsafePointer<MIDIEventList>, srcConnRefCon: UnsafeMutableRawPointer?) {
        let numPackets = Int(eventListPtr.pointee.numPackets)
        guard numPackets > 0 else { return }

        guard let packetOffset = MemoryLayout<MIDIEventList>.offset(of: \.packet),
              let wordsOffset = MemoryLayout<MIDIEventPacket>.offset(of: \.words) else {
            return
        }

        var bytes: [UInt8] = []
        bytes.reserveCapacity(numPackets * 3)

        var packetPtr = UnsafeRawPointer(eventListPtr)
            .advanced(by: packetOffset)
            .assumingMemoryBound(to: MIDIEventPacket.self)

        for _ in 0..<numPackets {
            let wordCount = Int(packetPtr.pointee.wordCount)
            if wordCount > 0 && wordCount <= 64 {
                let wordsPtr = UnsafeRawPointer(packetPtr)
                    .advanced(by: wordsOffset)
                    .assumingMemoryBound(to: UInt32.self)
                var idx = 0
                while idx < wordCount {
                    let word = wordsPtr[idx]
                    let mt = (word >> 28) & 0x0F
                    if mt == 0x2 {
                        let status = UInt8((word >> 16) & 0xFF)
                        let cmd = status & 0xF0
                        let d1 = UInt8((word >> 8) & 0x7F)
                        let d2 = UInt8(word & 0x7F)
                        if cmd == 0xC0 || cmd == 0xD0 {
                            bytes.append(status)
                            bytes.append(d1)
                        } else {
                            bytes.append(status)
                            bytes.append(d1)
                            bytes.append(d2)
                        }
                        idx += 1
                    } else if mt == 0x1 {
                        let status = UInt8((word >> 16) & 0xFF)
                        let d1 = UInt8((word >> 8) & 0x7F)
                        let d2 = UInt8(word & 0x7F)
                        if status != 0xF8 && status != 0xFE {
                            if status == 0xF2 {
                                bytes.append(status)
                                bytes.append(d1)
                                bytes.append(d2)
                            } else if status == 0xF1 || status == 0xF3 {
                                bytes.append(status)
                                bytes.append(d1)
                            } else {
                                bytes.append(status)
                            }
                        }
                        idx += 1
                    } else if mt == 0x3 || mt == 0x4 {
                        if mt == 0x4 && idx + 1 < wordCount {
                            let statusByte = UInt8((word >> 16) & 0xFF)
                            let cmd = statusByte & 0xF0
                            let d1 = UInt8((word >> 8) & 0x7F)
                            let word2 = wordsPtr[idx + 1]
                            if cmd == 0x90 || cmd == 0x80 {
                                let vel16 = UInt16((word2 >> 16) & 0xFFFF)
                                var vel7 = UInt8(vel16 >> 9)
                                if cmd == 0x90 && vel16 > 0 && vel7 == 0 {
                                    vel7 = 1
                                }
                                bytes.append(statusByte)
                                bytes.append(d1)
                                bytes.append(vel7)
                            } else if cmd == 0xB0 {
                                let val7 = UInt8((word2 >> 25) & 0x7F)
                                bytes.append(statusByte)
                                bytes.append(d1)
                                bytes.append(val7)
                            }
                        }
                        idx += 2
                    } else if mt == 0x5 || mt == 0xD || mt == 0xF {
                        idx += 4
                    } else {
                        idx += 1
                    }
                }
            }
            packetPtr = UnsafePointer(MIDIEventPacketNext(packetPtr))
        }

        guard !bytes.isEmpty else { return }
        let endpointVal = UInt(bitPattern: srcConnRefCon)
        let portId = endpointVal != 0 ? "coremidi-\(endpointVal)" : "coremidi-default"
        DispatchQueue.main.async { [weak self] in
            self?.onMIDIData?(portId, bytes)
        }
    }

    func presentBluetoothPairing(from presenter: UIViewController) {
        if let existing = activePairingNav, existing.presentingViewController != nil {
            return
        }

        let btVC = CABTMIDICentralViewController()
        btVC.title = "蓝牙连接电钢琴 (KDP120)"
        btVC.navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "完成",
            style: .done,
            target: self,
            action: #selector(dismissPairingModal)
        )

        let nav = UINavigationController(rootViewController: btVC)
        nav.modalPresentationStyle = .formSheet
        nav.preferredContentSize = CGSize(width: 540, height: 560)
        nav.overrideUserInterfaceStyle = .dark
        nav.navigationBar.tintColor = UIColor(red: 244.0 / 255.0, green: 216.0 / 255.0, blue: 163.0 / 255.0, alpha: 1.0)
        activePairingNav = nav

        var top = presenter
        while let next = top.presentedViewController {
            if next.isBeingDismissed { break }
            top = next
        }
        top.present(nav, animated: true) { [weak self] in
            self?.refreshSources(forceNotify: true)
        }
    }

    @objc private func dismissPairingModal() {
        activePairingNav?.dismiss(animated: true) { [weak self] in
            self?.refreshSources(forceNotify: true)
        }
        activePairingNav = nil
        refreshSources(forceNotify: true)
    }
}
