// 房間掃描與定位：網頁呼叫 window.Capacitor.Plugins.RoomScan
//   info()                         → { lidar, arkit }
//   scan({ id })                   → 全螢幕掃描。有光達：掃出房間的立體網格，並用相機畫面替網格上色
//                                    沒有光達：記錄相機看到的特徵點（帶顏色的點雲）
//                                    回傳 { kind: 'mesh'|'points', verts, tris, start, mapSaved }
//   meshUrl({ id })                → { url, exists }：掃描結果檔（ZSM1 二進位格式，見 writeMesh）
//   startTracking({ id, useMap })  → 用存下來的 ARWorldMap 對位，之後持續送出 'pose' 事件
//                                    { x, y, z, yaw, state, relocalized }（與掃描時同一個座標系）
//   stopTracking()
//   deleteRoom({ id })
// 相機影像只在手機上即時處理：掃描時取小張畫面替模型上色，不錄影、不上傳
import Foundation
import UIKit
import Capacitor
import ARKit
import SceneKit

@objc(RoomScanPlugin)
public class RoomScanPlugin: CAPPlugin, CAPBridgedPlugin, ARSessionDelegate {
    public let identifier = "RoomScanPlugin"
    public let jsName = "RoomScan"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "meshUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteRoom", returnType: CAPPluginReturnPromise),
    ]

    private var tracker: ARSession?
    private var lastEmit: TimeInterval = 0
    private var relocalized = false
    private var hadMap = false

    static func fileURL(_ id: String, _ ext: String) -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("rooms", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let safe = String(id.filter { $0.isLetter || $0.isNumber }.prefix(40))
        return dir.appendingPathComponent("\(safe).\(ext)")
    }

    // 直接讀 options：getString 會先把整包轉成 JSObject，從直通管道來的參數（NSString）轉不過去就變 nil
    static func roomId(_ call: CAPPluginCall) -> String? { call.options["id"] as? String }
    static var scanning = false

    static var hasLidar: Bool { ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) }

    public override func load() { CrashLog.install() }

    // 直通管道（AppViewController）用：送事件、依名稱呼叫方法
    var eventSink: ((String, [String: Any]) -> Void)?
    weak var hostVC: UIViewController?
    func emit(_ name: String, _ data: [String: Any]) {
        notifyListeners(name, data: data)
        eventSink?(name, data)
    }
    func perform(method: String, call: CAPPluginCall) {
        CrashLog.install()
        switch method {
        case "info": info(call)
        case "scan": scan(call)
        case "meshUrl": meshUrl(call)
        case "startTracking": startTracking(call)
        case "stopTracking": stopTracking(call)
        case "deleteRoom": deleteRoom(call)
        default: call.reject("unknown method \(method)")
        }
    }

    @objc func info(_ call: CAPPluginCall) {
        var r: [String: Any] = ["lidar": RoomScanPlugin.hasLidar, "arkit": ARWorldTrackingConfiguration.isSupported]
        if let c = CrashLog.take() { r["lastCrash"] = c }
        r["step"] = CrashLog.crumb
        r["scanning"] = RoomScanPlugin.scanning
        call.resolve(r)
    }

    @objc func scan(_ call: CAPPluginCall) {
        guard let id = RoomScanPlugin.roomId(call), !id.isEmpty else { call.reject("missing id"); return }
        let forcePoints = (call.options["forcePoints"] as? Bool) ?? false
        CrashLog.crumb = "收到 scan 呼叫"
        DispatchQueue.main.async {
            CrashLog.crumb = "scan 開始（光達：\(RoomScanPlugin.hasLidar)）"
            if RoomScanPlugin.scanning { call.reject("掃描畫面已經開著"); return }
            self.stopTrackingSession()
            let vc = RoomScanViewController(roomId: id, lidar: RoomScanPlugin.hasLidar && !forcePoints)
            vc.onFinish = { result in
                RoomScanPlugin.scanning = false
                if let r = result {
                    if let e = r["error"] as? String { call.reject(e) } else { call.resolve(r) }
                } else { call.reject("cancelled", "CANCELLED") }
            }
            vc.modalPresentationStyle = .fullScreen
            guard var host = self.bridge?.viewController ?? self.hostVC else { call.reject("找不到 App 畫面（no view controller）"); return }
            while let top = host.presentedViewController, !top.isBeingDismissed { host = top }
            if host.view.window == nil { call.reject("App 畫面還沒準備好（no window）"); return }
            CrashLog.crumb = "開啟掃描畫面（從 \(type(of: host))）"
            RoomScanPlugin.scanning = true
            host.present(vc, animated: true) { CrashLog.crumb = "掃描畫面已顯示" }
        }
    }

    @objc func meshUrl(_ call: CAPPluginCall) {
        guard let id = RoomScanPlugin.roomId(call), !id.isEmpty else { call.reject("missing id"); return }
        let u = RoomScanPlugin.fileURL(id, "mesh")
        call.resolve(["url": u.absoluteString, "exists": FileManager.default.fileExists(atPath: u.path)])
    }

    @objc func startTracking(_ call: CAPPluginCall) {
        guard let id = RoomScanPlugin.roomId(call), !id.isEmpty else { call.reject("missing id"); return }
        let useMap = (call.options["useMap"] as? Bool) ?? true
        DispatchQueue.main.async {
            self.stopTrackingSession()
            let config = ARWorldTrackingConfiguration()
            config.worldAlignment = .gravity
            var hasMap = false
            if useMap,
               let data = try? Data(contentsOf: RoomScanPlugin.fileURL(id, "worldmap")),
               let map = try? NSKeyedUnarchiver.unarchivedObject(ofClass: ARWorldMap.self, from: data) {
                config.initialWorldMap = map
                hasMap = true
            }
            let s = ARSession()
            s.delegate = self
            self.tracker = s
            self.hadMap = hasMap
            self.relocalized = !hasMap
            self.lastEmit = 0
            s.run(config, options: [.resetTracking, .removeExistingAnchors])
            // 尋煞和鎮煞時不會一直碰螢幕，不能讓手機自動鎖定
            UIApplication.shared.isIdleTimerDisabled = true
            call.resolve(["hasMap": hasMap])
        }
    }

    @objc func stopTracking(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopTrackingSession()
            call.resolve()
        }
    }

    @objc func deleteRoom(_ call: CAPPluginCall) {
        if let id = RoomScanPlugin.roomId(call), !id.isEmpty {
            try? FileManager.default.removeItem(at: RoomScanPlugin.fileURL(id, "worldmap"))
            try? FileManager.default.removeItem(at: RoomScanPlugin.fileURL(id, "mesh"))
        }
        call.resolve()
    }

    private func stopTrackingSession() {
        tracker?.pause()
        tracker?.delegate = nil
        tracker = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    // 相機沒權限或中斷：告訴網頁端顯示原因和重試
    public func session(_ session: ARSession, didFailWithError error: Error) {
        let denied = (error as? ARError)?.code == .cameraUnauthorized
        emit("trackError", ["denied": denied])
    }

    // 來電、切到別的 App 回來後：嘗試接回原本的座標，煞點位置才不會跑掉
    public func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { true }

    public func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let now = frame.timestamp
        if now - lastEmit < 0.066 { return }
        lastEmit = now
        let cam = frame.camera
        var state = "normal"
        switch cam.trackingState {
        case .normal:
            state = "normal"
            if hadMap && !relocalized { relocalized = true }
        case .notAvailable:
            state = "unavailable"
        case .limited(let reason):
            switch reason {
            case .relocalizing: state = "relocalizing"
            case .initializing: state = "initializing"
            case .excessiveMotion: state = "excessiveMotion"
            case .insufficientFeatures: state = "insufficientFeatures"
            @unknown default: state = "limited"
            }
        }
        emit("pose", RoomScanPlugin.pose(cam.transform, state: state, relocalized: relocalized))
    }

    // 相機位置與水平朝向（相機看出去的方向投影到地面；forward = (sin yaw, cos yaw)）
    static func pose(_ m: simd_float4x4, state: String, relocalized: Bool) -> [String: Any] {
        let t = m.columns.3
        let f = m.columns.2
        let yaw = atan2(Double(-f.x), Double(-f.z))
        return ["x": Double(t.x), "y": Double(t.y), "z": Double(t.z), "yaw": yaw, "state": state, "relocalized": relocalized]
    }
}

// 一張縮小的相機畫面（替模型上色用）
final class Keyframe {
    let w: Int, h: Int
    let rgb: [UInt8]
    let depth: [Float32]?
    let dw: Int, dh: Int
    let view: simd_float4x4
    let fx: Float, fy: Float, cx: Float, cy: Float
    let pos: simd_float3
    init(w: Int, h: Int, rgb: [UInt8], depth: [Float32]?, dw: Int, dh: Int, view: simd_float4x4, fx: Float, fy: Float, cx: Float, cy: Float, pos: simd_float3) {
        self.w = w; self.h = h; self.rgb = rgb; self.depth = depth; self.dw = dw; self.dh = dh
        self.view = view; self.fx = fx; self.fy = fy; self.cx = cx; self.cy = cy; self.pos = pos
    }
}

@inline(__always) private func u8(_ v: Float) -> UInt8 { UInt8(max(0, min(255, v))) }

// 全螢幕掃描畫面
final class RoomScanViewController: UIViewController, ARSCNViewDelegate, ARSessionDelegate {
    var onFinish: (([String: Any]?) -> Void)?
    private let roomId: String
    private let lidar: Bool
    private let arView = ARSCNView()
    private var keyframes: [Keyframe] = []
    private var lastKFPose: simd_float4x4?
    private var lastKFTime: TimeInterval = 0
    private var kfMove: Float = 0.25
    private var cloud: [Int64: (simd_float3, UInt8, UInt8, UInt8)] = [:]
    private var lastCloud: TimeInterval = 0
    private var startPose: [String: Any]?
    private var finishing = false
    private var frames = 0
    private var done = false
    private let doneBtn = UIButton(type: .system)
    private let cancelBtn = UIButton(type: .system)
    private let tip = UILabel()
    private let gold = UIColor(red: 0.85, green: 0.70, blue: 0.37, alpha: 1)

    init(roomId: String, lidar: Bool) {
        self.roomId = roomId
        self.lidar = lidar
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        CrashLog.crumb = "掃描畫面 viewDidLoad"
        view.backgroundColor = .black
        arView.frame = view.bounds
        arView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        arView.delegate = self
        arView.session.delegate = self
        arView.automaticallyUpdatesLighting = false
        if !lidar { arView.debugOptions = [.showFeaturePoints] }
        view.addSubview(arView)
        buildOverlay()
        CrashLog.crumb = "掃描畫面版面完成"
    }

    private func buildOverlay() {
        tip.textColor = UIColor(red: 0.95, green: 0.85, blue: 0.56, alpha: 1)
        tip.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        tip.numberOfLines = 0
        tip.textAlignment = .center
        tip.backgroundColor = UIColor(white: 0, alpha: 0.55)
        tip.layer.cornerRadius = 10
        tip.clipsToBounds = true
        tip.text = lidar ? "慢慢環視整個房間：地板、每面牆、床櫃桌椅都要掃到，金色網格會長在掃過的地方。"
                         : "這支 iPhone 沒有光達：鏡頭朝前，沿著牆邊慢慢走一圈、多看看家具。"
        for (b, title, bg) in [(doneBtn, "完成掃描", UIColor(red: 0.43, green: 0.29, blue: 0.11, alpha: 0.95)),
                               (cancelBtn, "取消", UIColor(white: 0.1, alpha: 0.8))] {
            b.setTitle(title, for: .normal)
            b.setTitleColor(gold, for: .normal)
            b.setTitleColor(UIColor.gray, for: .disabled)
            b.titleLabel?.font = UIFont.systemFont(ofSize: 18, weight: .bold)
            b.backgroundColor = bg
            b.layer.cornerRadius = 12
            b.layer.borderWidth = 1
            b.layer.borderColor = gold.cgColor
        }
        doneBtn.addTarget(self, action: #selector(tapDone), for: .touchUpInside)
        cancelBtn.addTarget(self, action: #selector(tapCancel), for: .touchUpInside)
        doneBtn.isEnabled = false
        [tip, doneBtn, cancelBtn].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; view.addSubview($0) }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            tip.topAnchor.constraint(equalTo: g.topAnchor, constant: 12),
            tip.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
            tip.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16),
            tip.heightAnchor.constraint(greaterThanOrEqualToConstant: 56),
            cancelBtn.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
            cancelBtn.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -12),
            cancelBtn.widthAnchor.constraint(equalToConstant: 96),
            cancelBtn.heightAnchor.constraint(equalToConstant: 54),
            doneBtn.leadingAnchor.constraint(equalTo: cancelBtn.trailingAnchor, constant: 12),
            doneBtn.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16),
            doneBtn.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -12),
            doneBtn.heightAnchor.constraint(equalToConstant: 54),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let c = ARWorldTrackingConfiguration()
        c.worldAlignment = .gravity
        if lidar {
            c.sceneReconstruction = .mesh
            if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) { c.frameSemantics.insert(.sceneDepth) }
        }
        CrashLog.crumb = "啟動相機（光達網格：\(lidar)）"
        arView.session.run(c)
        CrashLog.crumb = "相機已啟動，等第一張畫面"
        UIApplication.shared.isIdleTimerDisabled = true
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        UIApplication.shared.isIdleTimerDisabled = false
    }

    // 相機開不起來（沒給權限、被其他 App 佔用…）：關掉畫面並說明原因
    func session(_ session: ARSession, didFailWithError error: Error) {
        let denied = (error as? ARError)?.code == .cameraUnauthorized
        let msg = denied ? "沒有相機權限，請到「設定 → 找煞」打開相機" : "相機錯誤：\(error.localizedDescription)"
        DispatchQueue.main.async { self.finish(["error": msg]) }
    }

    // 來電、切到別的 App 回來後：接著原本的掃描，不要從新的原點開始
    func sessionShouldAttemptRelocalization(_ session: ARSession) -> Bool { true }

    // ── 掃描中：收集畫面 ──
    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !finishing else { return }
        if frames == 0 { CrashLog.crumb = "收到第一張相機畫面" }
        frames += 1
        if case .limited(let reason) = frame.camera.trackingState {
            switch reason {
            case .relocalizing: tip.text = "相機剛才中斷了，請把鏡頭對回剛才掃過的地方。"
            case .insufficientFeatures: tip.text = "太暗或牆面太素，看不清楚。開燈，或對著有家具的地方。"
            case .excessiveMotion: tip.text = "移動太快了，慢一點。"
            default: break
            }
        }
        guard case .normal = frame.camera.trackingState else { return }
        if startPose == nil { startPose = RoomScanPlugin.pose(frame.camera.transform, state: "normal", relocalized: true) }
        if lidar {
            if shouldKeyframe(frame) {
                CrashLog.crumb = "擷取第 \(keyframes.count + 1) 張上色畫面（已收 \(frames) 張）"
                captureKeyframe(frame)
                CrashLog.crumb = "掃描中（上色畫面 \(keyframes.count) 張、相機 \(frames) 張）"
            }
            if frame.timestamp - lastCloud > 0.5 {
                lastCloud = frame.timestamp
                let n = frame.anchors.reduce(0) { $0 + (($1 as? ARMeshAnchor)?.geometry.faces.count ?? 0) }
                if n > 2000 && !doneBtn.isEnabled { doneBtn.isEnabled = true }
                tip.text = n > 2000 ? "已掃到 \(n / 1000)K 個面。整個房間都掃過了，就按「完成掃描」。"
                                    : "慢慢環視房間…（已掃到 \(n) 個面）"
            }
        } else {
            if frame.timestamp - lastCloud < 0.2 { return }
            lastCloud = frame.timestamp
            CrashLog.crumb = "記錄點雲（\(cloud.count) 點）"
            collectPoints(frame)
            if cloud.count > 3000 && !doneBtn.isEnabled { doneBtn.isEnabled = true }
            tip.text = cloud.count > 3000 ? "已記錄 \(cloud.count) 個點。走完一圈就按「完成掃描」。"
                                          : "沿著牆邊慢慢走、多看看家具…（已記錄 \(cloud.count) 點）"
        }
    }

    private func shouldKeyframe(_ frame: ARFrame) -> Bool {
        let t = frame.camera.transform
        guard frame.timestamp - lastKFTime > 0.35 else { return false }
        guard let l = lastKFPose else { return true }
        let move = simd_distance(simd_float3(t.columns.3.x, t.columns.3.y, t.columns.3.z), simd_float3(l.columns.3.x, l.columns.3.y, l.columns.3.z))
        let fa = simd_float3(t.columns.2.x, t.columns.2.y, t.columns.2.z), fb = simd_float3(l.columns.2.x, l.columns.2.y, l.columns.2.z)
        return move > kfMove || simd_dot(fa, fb) < 0.97
    }

    private func captureKeyframe(_ frame: ARFrame) {
        let pb = frame.capturedImage
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard CVPixelBufferGetPlaneCount(pb) >= 2,
              let yB = CVPixelBufferGetBaseAddressOfPlane(pb, 0)?.assumingMemoryBound(to: UInt8.self),
              let uvB = CVPixelBufferGetBaseAddressOfPlane(pb, 1)?.assumingMemoryBound(to: UInt8.self) else { return }
        let W = CVPixelBufferGetWidthOfPlane(pb, 0), H = CVPixelBufferGetHeightOfPlane(pb, 0)
        let yRow = CVPixelBufferGetBytesPerRowOfPlane(pb, 0), uvRow = CVPixelBufferGetBytesPerRowOfPlane(pb, 1)
        let w = 320, h = max(1, H * 320 / max(W, 1))
        var rgb = [UInt8](repeating: 0, count: w * h * 3)
        for y in 0..<h {
            let sy = y * H / h
            for x in 0..<w {
                let sx = x * W / w
                let Y = Float(yB[sy * yRow + sx]), ui = (sy / 2) * uvRow + (sx / 2) * 2
                let cb = Float(uvB[ui]) - 128, cr = Float(uvB[ui + 1]) - 128
                let i = (y * w + x) * 3
                rgb[i] = u8(Y + 1.402 * cr)
                rgb[i + 1] = u8(Y - 0.344136 * cb - 0.714136 * cr)
                rgb[i + 2] = u8(Y + 1.772 * cb)
            }
        }
        var depth: [Float32]? = nil
        var dw = 0, dh = 0
        if let dm = frame.sceneDepth?.depthMap {
            CVPixelBufferLockBaseAddress(dm, .readOnly)
            dw = CVPixelBufferGetWidth(dm); dh = CVPixelBufferGetHeight(dm)
            let row = CVPixelBufferGetBytesPerRow(dm)
            if let b = CVPixelBufferGetBaseAddress(dm) {
                var d = [Float32](repeating: 0, count: dw * dh)
                for y in 0..<dh {
                    let r = (b + y * row).assumingMemoryBound(to: Float32.self)
                    for x in 0..<dw { d[y * dw + x] = r[x] }
                }
                depth = d
            }
            CVPixelBufferUnlockBaseAddress(dm, .readOnly)
        }
        let K = frame.camera.intrinsics, s = Float(w) / Float(W)
        let t = frame.camera.transform
        keyframes.append(Keyframe(w: w, h: h, rgb: rgb, depth: depth, dw: dw, dh: dh, view: simd_inverse(t),
                                  fx: K.columns.0.x * s, fy: K.columns.1.y * s, cx: K.columns.2.x * s, cy: K.columns.2.y * s,
                                  pos: simd_float3(t.columns.3.x, t.columns.3.y, t.columns.3.z)))
        lastKFPose = t
        lastKFTime = frame.timestamp
        if keyframes.count >= 180 {
            keyframes = keyframes.enumerated().filter { $0.offset % 2 == 1 }.map { $0.element }
            kfMove *= 1.5
        }
    }

    // 沒有光達：特徵點上色
    private func collectPoints(_ frame: ARFrame) {
        guard let pts = frame.rawFeaturePoints?.points, !pts.isEmpty, cloud.count < 250_000 else { return }
        let pb = frame.capturedImage
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        guard CVPixelBufferGetPlaneCount(pb) >= 2,
              let yB = CVPixelBufferGetBaseAddressOfPlane(pb, 0)?.assumingMemoryBound(to: UInt8.self),
              let uvB = CVPixelBufferGetBaseAddressOfPlane(pb, 1)?.assumingMemoryBound(to: UInt8.self) else { return }
        let W = CVPixelBufferGetWidthOfPlane(pb, 0), H = CVPixelBufferGetHeightOfPlane(pb, 0)
        let yRow = CVPixelBufferGetBytesPerRowOfPlane(pb, 0), uvRow = CVPixelBufferGetBytesPerRowOfPlane(pb, 1)
        let K = frame.camera.intrinsics, view = simd_inverse(frame.camera.transform)
        for p in pts {
            let kx = Int64((p.x * 33).rounded()) & 0x1FFFFF, ky = Int64((p.y * 33).rounded()) & 0x1FFFFF, kz = Int64((p.z * 33).rounded()) & 0x1FFFFF
            let key = (kx << 42) | (ky << 21) | kz
            if cloud[key] != nil { continue }
            let c = view * simd_float4(p, 1), d = -c.z
            if d < 0.15 { continue }
            let u = Int(K.columns.0.x * c.x / d + K.columns.2.x), v = Int(K.columns.1.y * (-c.y) / d + K.columns.2.y)
            if u < 0 || v < 0 || u >= W || v >= H { continue }
            let Y = Float(yB[v * yRow + u]), ui = (v / 2) * uvRow + (u / 2) * 2
            let cb = Float(uvB[ui]) - 128, cr = Float(uvB[ui + 1]) - 128
            cloud[key] = (p, u8(Y + 1.402 * cr), u8(Y - 0.344136 * cb - 0.714136 * cr), u8(Y + 1.772 * cb))
        }
    }

    // ── 掃描中：相機畫面上長出金色網格 ──
    private func meshGeometry(_ g: ARMeshGeometry, fill: Bool) -> SCNGeometry {
        let v = g.vertices
        let vData = Data(bytes: v.buffer.contents(), count: v.buffer.length)
        let src = SCNGeometrySource(data: vData, semantic: .vertex, vectorCount: v.count, usesFloatComponents: true,
                                    componentsPerVector: 3, bytesPerComponent: 4, dataOffset: v.offset, dataStride: v.stride)
        let f = g.faces
        let fData = Data(bytes: f.buffer.contents(), count: f.count * f.indexCountPerPrimitive * f.bytesPerIndex)
        let el = SCNGeometryElement(data: fData, primitiveType: .triangles, primitiveCount: f.count, bytesPerIndex: f.bytesPerIndex)
        let geo = SCNGeometry(sources: [src], elements: [el])
        let m = SCNMaterial()
        m.lightingModel = .constant
        m.isDoubleSided = true
        if fill {
            m.diffuse.contents = UIColor(red: 0.85, green: 0.62, blue: 0.25, alpha: 0.18)
            m.writesToDepthBuffer = false
        } else {
            m.diffuse.contents = UIColor(red: 1.0, green: 0.82, blue: 0.45, alpha: 0.85)
            m.fillMode = .lines
        }
        geo.materials = [m]
        return geo
    }

    func renderer(_ renderer: SCNSceneRenderer, nodeFor anchor: ARAnchor) -> SCNNode? {
        guard let a = anchor as? ARMeshAnchor else { return nil }
        CrashLog.render = 1
        let n = SCNNode()
        n.addChildNode(SCNNode(geometry: meshGeometry(a.geometry, fill: true)))
        n.addChildNode(SCNNode(geometry: meshGeometry(a.geometry, fill: false)))
        return n
    }

    func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) {
        guard let a = anchor as? ARMeshAnchor, node.childNodes.count == 2 else { return }
        node.childNodes[0].geometry = meshGeometry(a.geometry, fill: true)
        node.childNodes[1].geometry = meshGeometry(a.geometry, fill: false)
        CrashLog.render = 2
    }

    // ── 完成 ──
    @objc private func tapDone() {
        guard !finishing else { return }
        finishing = true
        CrashLog.crumb = "按下完成，存房間地圖"
        doneBtn.isEnabled = false
        cancelBtn.isEnabled = false
        tip.text = "正在記住這個房間…"
        arView.session.getCurrentWorldMap { [weak self] map, _ in
            guard let self = self else { return }
            var saved = false
            if let map = map,
               let data = try? NSKeyedArchiver.archivedData(withRootObject: map, requiringSecureCoding: true) {
                saved = (try? data.write(to: RoomScanPlugin.fileURL(self.roomId, "worldmap"), options: .atomic)) != nil
            }
            DispatchQueue.main.async { self.buildModel(mapSaved: saved) }
        }
    }

    private func buildModel(mapSaved: Bool) {
        CrashLog.crumb = "整理模型（地圖已存：\(mapSaved)）"
        tip.text = lidar ? "正在替房間模型上色…" : "正在整理點雲…"
        var pos: [Float] = []
        var idx: [UInt32] = []
        if lidar {
            let anchors = (arView.session.currentFrame?.anchors ?? []).compactMap { $0 as? ARMeshAnchor }
            for a in anchors {
                let g = a.geometry, vs = g.vertices, base = vs.buffer.contents()
                let start = UInt32(pos.count / 3)
                pos.reserveCapacity(pos.count + vs.count * 3)
                for i in 0..<vs.count {
                    let p = (base + vs.offset + vs.stride * i).assumingMemoryBound(to: Float.self)
                    let w = a.transform * simd_float4(p[0], p[1], p[2], 1)
                    pos.append(w.x); pos.append(w.y); pos.append(w.z)
                }
                let f = g.faces, fb = f.buffer.contents(), n = f.count * f.indexCountPerPrimitive
                idx.reserveCapacity(idx.count + n)
                for i in 0..<n {
                    let v: UInt32 = f.bytesPerIndex == 4 ? fb.load(fromByteOffset: i * 4, as: UInt32.self)
                                                         : UInt32(fb.load(fromByteOffset: i * 2, as: UInt16.self))
                    idx.append(start + v)
                }
            }
        }
        let kfs = keyframes, pts = Array(cloud.values), lidar = self.lidar, id = roomId
        arView.session.pause()
        DispatchQueue.global(qos: .userInitiated).async {
            var col: [UInt8] = []
            if lidar {
                let nv = pos.count / 3
                col = [UInt8](repeating: 255, count: nv * 4)
                for i in 0..<nv {
                    let p = simd_float3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2])
                    let c = RoomScanViewController.colorOf(p, kfs) ?? (110, 100, 90)
                    col[i * 4] = c.0; col[i * 4 + 1] = c.1; col[i * 4 + 2] = c.2
                }
            } else {
                for (p, r, g, b) in pts {
                    pos.append(p.x); pos.append(p.y); pos.append(p.z)
                    col.append(r); col.append(g); col.append(b); col.append(255)
                }
            }
            let ok = pos.count >= 9 && RoomScanViewController.writeMesh(RoomScanPlugin.fileURL(id, "mesh"), pos, col, idx)
            let nv = pos.count / 3, nt = idx.count / 3
            DispatchQueue.main.async {
                guard ok else { self.finish(["error": "模型存檔失敗（\(nv) 個點）"]); return }
                var r: [String: Any] = ["kind": lidar ? "mesh" : "points", "verts": nv, "tris": nt, "mapSaved": mapSaved]
                if let s = self.startPose { r["start"] = s }
                self.finish(r)
            }
        }
    }

    // 從最新的畫面往回找：這個點在畫面內、沒有被擋住，就取那裡的顏色
    static func colorOf(_ p: simd_float3, _ kfs: [Keyframe]) -> (UInt8, UInt8, UInt8)? {
        for k in kfs.reversed() {
            if simd_distance(p, k.pos) > 6 { continue }
            let c = k.view * simd_float4(p, 1), d = -c.z
            if d < 0.15 { continue }
            let u = k.fx * c.x / d + k.cx, v = k.fy * (-c.y) / d + k.cy
            if u < 2 || v < 2 || u > Float(k.w - 3) || v > Float(k.h - 3) { continue }
            if let dep = k.depth, k.dw > 0 {
                let du = min(k.dw - 1, Int(u / Float(k.w) * Float(k.dw))), dv = min(k.dh - 1, Int(v / Float(k.h) * Float(k.dh)))
                let z = dep[dv * k.dw + du]
                if z > 0 && abs(z - d) > 0.06 + 0.03 * d { continue }
            }
            let i = (Int(v) * k.w + Int(u)) * 3
            return (k.rgb[i], k.rgb[i + 1], k.rgb[i + 2])
        }
        return nil
    }

    // ZSM1：'ZSM1' | 頂點數 u32 | 索引數 u32 | 座標 f32×3n | 顏色 rgba u8×4n | 三角形索引 u32×m（小端序）
    static func writeMesh(_ url: URL, _ pos: [Float], _ col: [UInt8], _ idx: [UInt32]) -> Bool {
        var data = Data()
        data.append(contentsOf: Array("ZSM1".utf8))
        var nv = UInt32(pos.count / 3).littleEndian, ni = UInt32(idx.count).littleEndian
        withUnsafeBytes(of: &nv) { data.append(contentsOf: $0) }
        withUnsafeBytes(of: &ni) { data.append(contentsOf: $0) }
        pos.withUnsafeBufferPointer { data.append($0) }
        col.withUnsafeBufferPointer { data.append($0) }
        idx.withUnsafeBufferPointer { data.append($0) }
        return (try? data.write(to: url, options: .atomic)) != nil
    }

    @objc private func tapCancel() {
        guard !finishing else { return }
        arView.session.pause()
        finish(nil)
    }

    private func finish(_ r: [String: Any]?) {
        guard !done else { return }
        done = true
        dismiss(animated: true) { self.onFinish?(r) }
    }
}

// 當機紀錄：掃描是原生程式，當掉時網頁看不到原因。把最後走到的步驟和呼叫堆疊寫進檔案，
// 下次開 App 時由 info() 交給網頁顯示，方便回報。只存在手機上。
enum CrashLog {
    static var crumb = "App 啟動"
    static var render = 0
    private static var path = ""
    private static var installed = false
    private static var device = ""
    static func install() {
        guard !installed else { return }
        installed = true
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        path = dir.appendingPathComponent("zhaosha-lastcrash.txt").path
        var sys = utsname(); uname(&sys)
        let model = withUnsafeBytes(of: &sys.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        device = "機型 \(model)、iOS \(UIDevice.current.systemVersion)"
        NSSetUncaughtExceptionHandler { e in
            CrashLog.write("例外 \(e.name.rawValue)：\(e.reason ?? "")\n" + e.callStackSymbols.prefix(40).joined(separator: "\n"))
        }
        for sig in [SIGABRT, SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE] {
            signal(sig) { n in
                CrashLog.write("訊號 \(n)\n" + Thread.callStackSymbols.prefix(40).joined(separator: "\n"))
                signal(n, SIG_DFL)
                raise(n)
            }
        }
    }
    static func write(_ body: String) {
        guard !path.isEmpty else { return }
        let head = "\(device)\n最後步驟：\(crumb)（網格繪製 \(render)）\n"
        try? (head + body).write(toFile: path, atomically: false, encoding: .utf8)
    }
    static func take() -> String? {
        guard !path.isEmpty, let s = try? String(contentsOfFile: path, encoding: .utf8) else { return nil }
        try? FileManager.default.removeItem(atPath: path)
        return s
    }
}
