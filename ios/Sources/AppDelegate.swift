import UIKit
import AVFoundation

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private var rootVC: NocturneViewController?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        configureAudioSession()
        application.isIdleTimerDisabled = true

        let vc = NocturneViewController()
        self.rootVC = vc

        let win = UIWindow(frame: UIScreen.main.bounds)
        win.backgroundColor = UIColor(red: 5.0 / 255.0, green: 7.0 / 255.0, blue: 11.0 / 255.0, alpha: 1.0)
        win.rootViewController = vc
        win.makeKeyAndVisible()
        self.window = win

        if let launchURL = launchOptions?[.url] as? URL {
            vc.handleIncomingFileURL(launchURL)
        }

        return true
    }

    func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        rootVC?.handleIncomingFileURL(url)
        return true
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        configureAudioSession()
    }

    private func configureAudioSession() {
        do {
            // .playback overrides the iPad physical/control-center Silent Switch
            // so Web Audio demo piano & metronome always play clearly while practicing.
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setActive(true)
        } catch {
            // Non-fatal; Web Audio still runs with default category.
        }
    }
}
