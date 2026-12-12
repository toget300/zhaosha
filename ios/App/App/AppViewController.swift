import UIKit
import WebKit
import Capacitor

// 自己的 Capacitor 畫面：多註冊「房間掃描」外掛。
// 另外開一條直通管道 window.webkit.messageHandlers.roomscan，不經過 Capacitor 的外掛佇列，
// 網頁優先走這條（Capacitor 那條在手機上曾經收不到回應）。
class AppViewController: CAPBridgeViewController, WKScriptMessageHandler {
    let roomScan = RoomScanPlugin()

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(roomScan)
        guard let uc = webView?.configuration.userContentController else { return }
        uc.add(self, name: "roomscan")
        uc.addUserScript(WKUserScript(source: "window.__zsNative = 2;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        roomScan.hostVC = self
        roomScan.eventSink = { [weak self] name, data in self?.send("event", ["name": name, "data": data]) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? NSNumber,
              let method = body["method"] as? String else { return }
        let args = body["args"] as? [String: Any] ?? [:]
        let c = CAPPluginCall(callbackId: "zs\(id)", methodName: method, options: args, success: { [weak self] result, _ in
            self?.send("reply", ["id": id, "ok": true, "data": result?.data ?? [:]])
        }, error: { [weak self] err in
            self?.send("reply", ["id": id, "ok": false, "message": err?.message ?? "error", "code": err?.code ?? ""])
        })
        guard let call = c else {
            send("reply", ["id": id, "ok": false, "message": "無法建立呼叫", "code": ""])
            return
        }
        roomScan.perform(method: method, call: call)
    }

    private func send(_ kind: String, _ payload: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else {
            // 內容轉不成 JSON（例如 NaN）也要回覆，不能讓網頁一直等
            if kind == "reply", let id = payload["id"], payload["data"] != nil {
                send("reply", ["id": id, "ok": false, "message": "回傳資料格式錯誤", "code": ""])
            }
            return
        }
        let js = "window.__zsRoomScan && window.__zsRoomScan('\(kind)', \(json));"
        DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
    }
}
