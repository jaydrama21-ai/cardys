// App Attest bridge for the Capacitor app. Lets the server tell genuine copies
// of GemReady on real iPhones apart from scripts and modified apps.
// JS side: web/js/attest.js. Server side: backend/src/attest.ts.
//
// Setup (Xcode): add both files in ios/plugins/ to the App target, add the
// "App Attest" capability (entitlement com.apple.developer.devicecheck.appattest-environment
// = production), and set Main.storyboard's view controller class to
// GemReadyViewController (module: App). Written without a compiler.
import Capacitor
import CryptoKit
import DeviceCheck
import Foundation

@objc(AppAttestPlugin)
public class AppAttestPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppAttestPlugin"
    public let jsName = "AppAttest"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isSupported", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "attest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sign", returnType: CAPPluginReturnPromise),
    ]

    private let service = DCAppAttestService.shared

    @objc func isSupported(_ call: CAPPluginCall) {
        call.resolve(["supported": service.isSupported])
    }

    /// Makes a new key in the Secure Enclave and has Apple attest it against the server's challenge.
    @objc func attest(_ call: CAPPluginCall) {
        guard service.isSupported else { return call.reject("unsupported") }
        guard let challenge = call.getString("challenge") else { return call.reject("challenge required") }
        service.generateKey { keyId, error in
            guard let keyId = keyId, error == nil else { return call.reject("generateKey failed") }
            let hash = Data(SHA256.hash(data: Data(challenge.utf8)))
            self.service.attestKey(keyId, clientDataHash: hash) { attestation, error in
                guard let attestation = attestation, error == nil else { return call.reject("attestKey failed") }
                call.resolve(["keyId": keyId, "attestation": attestation.base64EncodedString()])
            }
        }
    }

    /// Signs the exact request body with the attested key.
    @objc func sign(_ call: CAPPluginCall) {
        guard let keyId = call.getString("keyId"), let payload = call.getString("payload") else { return call.reject("keyId and payload required") }
        let hash = Data(SHA256.hash(data: Data(payload.utf8)))
        service.generateAssertion(keyId, clientDataHash: hash) { assertion, error in
            guard let assertion = assertion, error == nil else { return call.reject("generateAssertion failed") }
            call.resolve(["assertion": assertion.base64EncodedString()])
        }
    }
}
