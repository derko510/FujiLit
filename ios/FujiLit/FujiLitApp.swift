import SwiftUI

@main
struct FujiLitApp: App {
    @StateObject private var camera = CameraManager()

    var body: some Scene {
        WindowGroup {
            TabView {
                CameraView(camera: camera)
                    .tabItem { Label("Camera", systemImage: "camera") }
                DiscoverView()
                    .tabItem { Label("Discover", systemImage: "sparkle.magnifyingglass") }
            }
        }
    }
}

// MARK: - Camera tab

struct CameraView: View {
    @ObservedObject var camera: CameraManager

    var body: some View {
        NavigationStack {
            List {
                Section {
                    statusRow
                    Button {
                        Task { await camera.readSlots() }
                    } label: {
                        Label("Read C1–C7", systemImage: "arrow.down.circle")
                    }
                    .disabled(!camera.isReady)
                } footer: {
                    Text("Connect the X-E5 with a USB-C cable and set the camera to USB RAW CONV./BACKUP RESTORE. Reading is read-only; the active custom slot is restored afterwards.")
                }

                if !camera.slots.isEmpty {
                    Section("Custom settings") {
                        ForEach(camera.slots) { slot in
                            NavigationLink(value: slot) {
                                SlotRow(slot: slot)
                            }
                        }
                    }
                }

                Section {
                    DisclosureGroup("Diagnostics") {
                        if camera.log.isEmpty {
                            Text("Nothing logged yet.").foregroundStyle(.secondary)
                        }
                        ForEach(Array(camera.log.enumerated()), id: \.offset) { _, line in
                            Text(line)
                                .font(.caption.monospaced())
                                .textSelection(.enabled)
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Camera")
            .navigationDestination(for: SlotRecipe.self) { SlotDetail(slot: $0) }
            .onAppear { camera.start() }
        }
    }

    @ViewBuilder
    private var statusRow: some View {
        switch camera.status {
        case .idle, .searching:
            Label {
                VStack(alignment: .leading) {
                    Text("Looking for a camera")
                    Text("Plug in the X-E5 over USB-C.").font(.caption).foregroundStyle(.secondary)
                }
            } icon: {
                ProgressView()
            }
        case .connecting(let name):
            Label("Connecting to \(name)…", systemImage: "cable.connector")
        case .ready(let name):
            Label(name, systemImage: "checkmark.circle.fill")
                .foregroundStyle(.green)
        case .reading(let slot):
            Label("Reading C\(slot) of 7…", systemImage: "arrow.triangle.2.circlepath")
        case .failed(let message):
            Label(message, systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange)
        }
    }
}

struct SlotRow: View {
    let slot: SlotRecipe

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text("C\(slot.slot)")
                .font(.subheadline.weight(.semibold).monospacedDigit())
                .frame(width: 36, height: 36)
                .background(Color.accentColor.opacity(0.15), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .foregroundStyle(.tint)
            VStack(alignment: .leading, spacing: 3) {
                Text(slot.name.isEmpty ? "Untitled" : slot.name)
                    .font(.body.weight(.medium))
                Label(slot.filmSimulation, systemImage: "film")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                Text(slot.summary)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
        .padding(.vertical, 2)
    }
}

struct SlotDetail: View {
    let slot: SlotRecipe

    var body: some View {
        List {
            Section {
                ForEach(slot.settings, id: \.label) { row in
                    LabeledContent(row.label, value: row.value)
                }
            } footer: {
                Text("Values marked “Value n” or shown as hex aren't decoded yet.")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("C\(slot.slot) \(slot.name)")
        .navigationBarTitleDisplayMode(.inline)
    }
}
