import SwiftUI
import BackgroundTasks

@main
struct KakuyomuReaderApp: App {
    @Environment(\.scenePhase) private var scenePhase
    private let refreshTaskId = "com.user.kakuyomureader.refresh"

    init() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshTaskId, using: nil) { task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            Self.scheduleNextRefresh(id: "com.user.kakuyomureader.refresh")
            refreshTask.expirationHandler = {
                refreshTask.setTaskCompleted(success: false)
            }
            // 가벼운 갱신 신호 완료 처리 (실제 번역은 앱 전면 실행 시 진행)
            refreshTask.setTaskCompleted(success: true)
        }
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
        }
        .onChange(of: scenePhase) { newPhase in
            if newPhase == .background {
                Self.scheduleNextRefresh(id: refreshTaskId)
            }
        }
    }

    private static func scheduleNextRefresh(id: String) {
        let request = BGAppRefreshTaskRequest(identifier: id)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
}
