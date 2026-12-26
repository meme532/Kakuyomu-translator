import SwiftUI

struct ContentView: View {
    @StateObject private var bridge = KakuyomuBridge()

    var body: some View {
        ZStack {
            // 상단/하단 Safe Area 바깥 영역만 배경색으로 채워 iPad UI 겹침/잘림 방지
            Color(red: 0.965, green: 0.957, blue: 0.937)
                .ignoresSafeArea()

            MainWebView(url: AppConfig.webAppURL, bridge: bridge)
                .ignoresSafeArea()
        }
        .sheet(isPresented: $bridge.showLoginSheet, onDismiss: {
            bridge.handleLoginDismissed()
        }) {
            KakuyomuLoginSheet(bridge: bridge)
        }
    }
}
