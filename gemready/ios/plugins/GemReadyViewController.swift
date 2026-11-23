// Registers GemReady's own native plugins with Capacitor.
// Set Main.storyboard → Bridge View Controller → Custom Class to this.
import Capacitor
import UIKit

class GemReadyViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppAttestPlugin())
    }
}
