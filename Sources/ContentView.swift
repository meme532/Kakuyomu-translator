import SwiftUI
import Translation

struct ContentView: View {
    @StateObject private var bridge = KakuyomuBridge()

    var body: some View {
        ZStack {
            // 상단/하단 Safe Area 바깥 영역만 배경색으로 채워 iPad UI 겹침/잘림 방지
            Color(red: 0.965, green: 0.957, blue: 0.937)
                .ignoresSafeArea()

            MainWebView(url: AppConfig.webAppURL, bridge: bridge)
                .ignoresSafeArea()
            if #available(iOS 18.0, *), let job = bridge.deviceJob {
                Color.clear.frame(width: 1, height: 1)
                    .allowsHitTesting(false)
                    .translationTask(source: Locale.Language(identifier: "ja"),
                                     target: Locale.Language(identifier: "ko")) { session in
                        var values = [String](repeating: "", count: job.source.count)
                        do {
                            try await session.prepareTranslation()
                            for (index, text) in job.source.enumerated() {
                                if Task.isCancelled { break }
                                if let response = try? await session.translate(text) {
                                    values[index] = response.targetText
                                }
                            }
                            await bridge.finishTranslation(job, results: values)
                        } catch {
                            await bridge.finishTranslation(job, results: values, error: "일본어와 한국어 번역 언어팩을 확인해 주세요.")
                        }
                    }
                    .id(job.id)
            }
        }
        .sheet(isPresented: $bridge.showLoginSheet, onDismiss: {
            bridge.handleLoginDismissed()
        }) {
            KakuyomuLoginSheet(bridge: bridge)
        }
    }
}
