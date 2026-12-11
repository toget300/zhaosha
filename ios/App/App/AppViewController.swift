import UIKit
import Capacitor

// 自己的 Capacitor 畫面：多註冊「房間掃描」外掛
class AppViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(RoomScanPlugin())
    }
}
