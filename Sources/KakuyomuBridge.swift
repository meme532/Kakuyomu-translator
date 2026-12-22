import SwiftUI
import WebKit

final class KakuyomuBridge: NSObject, ObservableObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    @Published var showLoginSheet = false
    weak var mainWebView: WKWebView?

    private var pendingLoginReqId: String?
    private var fetcher: KakuyomuEpisodeFetcher?
    private var printWebView: WKWebView?
    private var pendingPrintReqId: String?
    private var pendingPrintTitle: String = "카쿠요무 번역본"

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "kakuyomuBridge",
              let body = message.body as? [String: Any],
              let reqId = body["id"] as? String,
              let action = body["action"] as? String else {
            return
        }

        switch action {
        case "openLogin":
            pendingLoginReqId = reqId
            DispatchQueue.main.async {
                self.showLoginSheet = true
            }

        case "checkLogin":
            checkLoginCookie { loggedIn in
                self.resolve(reqId: reqId, ok: true, payload: ["loggedIn": loggedIn])
            }

        case "logout":
            clearKakuyomuCookies {
                self.resolve(reqId: reqId, ok: true, payload: ["loggedIn": false])
            }

        case "setKeepAwake":
            let enabled = (body["enabled"] as? Bool) ?? false
            DispatchQueue.main.async {
                UIApplication.shared.isIdleTimerDisabled = enabled
                self.resolve(reqId: reqId, ok: true, payload: ["enabled": enabled])
            }

        case "printHtml":
            let html = (body["html"] as? String) ?? ""
            let title = (body["title"] as? String) ?? "카쿠요무 번역본"
            DispatchQueue.main.async {
                guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
                      let rootVC = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
                    self.resolve(reqId: reqId, ok: false, payload: ["message": "인쇄 화면을 열 수 없습니다."])
                    return
                }
                self.printWebView?.removeFromSuperview()
                let config = WKWebViewConfiguration()
                let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1123), configuration: config)
                wv.alpha = 0.01
                wv.isUserInteractionEnabled = false
                wv.navigationDelegate = self
                rootVC.view.addSubview(wv)
                self.printWebView = wv
                self.pendingPrintReqId = reqId
                self.pendingPrintTitle = title
                wv.loadHTMLString(html, baseURL: URL(string: "https://cdn.jsdelivr.net"))
            }

        case "openExternal":
            guard let rawUrl = body["url"] as? String, let url = URL(string: rawUrl) else {
                resolve(reqId: reqId, ok: false, payload: ["message": "올바른 URL이 아닙니다."])
                return
            }
            DispatchQueue.main.async {
                UIApplication.shared.open(url, options: [:]) { success in
                    self.resolve(reqId: reqId, ok: success, payload: ["opened": success])
                }
            }

        case "fetchEpisode":
            guard let rawUrl = body["url"] as? String, let url = URL(string: rawUrl) else {
                resolve(reqId: reqId, ok: false, payload: ["message": "올바른 카쿠요무 URL이 아닙니다."])
                return
            }
            fetchEpisode(url: url, reqId: reqId)

        case "fetchWorkToc":
            guard let rawUrl = body["url"] as? String, let url = URL(string: rawUrl) else {
                resolve(reqId: reqId, ok: false, payload: ["message": "올바른 소설 메인 URL이 아닙니다."])
                return
            }
            fetchWorkToc(url: url, reqId: reqId)

        default:
            resolve(reqId: reqId, ok: false, payload: ["message": "지원하지 않는 요청입니다: \(action)"])
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        return nil
    }

    func handleLoginDismissed() {
        guard let reqId = pendingLoginReqId else { return }
        pendingLoginReqId = nil
        checkLoginCookie { loggedIn in
            self.resolve(reqId: reqId, ok: true, payload: ["loggedIn": loggedIn])
        }
    }

    private func checkLoginCookie(completion: @escaping (Bool) -> Void) {
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            let hasSession = cookies.contains { cookie in
                cookie.domain.contains("kakuyomu.jp") &&
                (cookie.name.lowercased().contains("session") || cookie.name.contains("user") || cookie.name.contains("next"))
            }
            DispatchQueue.main.async {
                completion(hasSession)
            }
        }
    }

    private func clearKakuyomuCookies(completion: @escaping () -> Void) {
        let store = WKWebsiteDataStore.default().httpCookieStore
        store.getAllCookies { cookies in
            let targets = cookies.filter { $0.domain.contains("kakuyomu.jp") }
            let group = DispatchGroup()
            for cookie in targets {
                group.enter()
                store.delete(cookie) { group.leave() }
            }
            group.notify(queue: .main) { completion() }
        }
    }

    private func fetchWorkToc(url: URL, reqId: String) {
        let f = KakuyomuEpisodeFetcher()
        self.fetcher = f
        f.fetchToc(url: url) { [weak self] result in
            DispatchQueue.main.async {
                self?.fetcher = nil
                switch result {
                case .success(let payload):
                    self?.resolve(reqId: reqId, ok: true, payload: payload)
                case .failure(let error):
                    self?.resolve(reqId: reqId, ok: false, payload: ["message": error.localizedDescription])
                }
            }
        }
    }

    private func fetchEpisode(url: URL, reqId: String) {
        let f = KakuyomuEpisodeFetcher()
        self.fetcher = f
        f.fetch(url: url) { [weak self] result in
            DispatchQueue.main.async {
                self?.fetcher = nil
                switch result {
                case .success(let payload):
                    self?.resolve(reqId: reqId, ok: true, payload: payload)
                case .failure(let error):
                    self?.resolve(reqId: reqId, ok: false, payload: ["message": error.localizedDescription])
                }
            }
        }
    }


    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.printWebView, let reqId = self.pendingPrintReqId else { return }
        let title = self.pendingPrintTitle
        // Pretendard 웹폰트 로딩 완료 대기 후 실제 WebKit 레이아웃으로 인쇄/PDF 시트 표시
        webView.evaluateJavaScript("document.fonts ? document.fonts.ready.then(() => true) : true") { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
                      let rootVC = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
                    self.cleanupPrintWebView()
                    self.resolve(reqId: reqId, ok: false, payload: ["message": "인쇄 화면을 열 수 없습니다."])
                    return
                }
                let printController = UIPrintInteractionController.shared
                let printInfo = UIPrintInfo(dictionary: nil)
                printInfo.outputType = .general
                printInfo.jobName = title
                printController.printInfo = printInfo
                printController.printFormatter = webView.viewPrintFormatter()
                printController.present(from: rootVC.view.bounds, in: rootVC.view, animated: true) { _, completed, error in
                    self.cleanupPrintWebView()
                    if let error = error {
                        self.resolve(reqId: reqId, ok: false, payload: ["message": error.localizedDescription])
                    } else {
                        self.resolve(reqId: reqId, ok: true, payload: ["completed": completed])
                    }
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard webView === self.printWebView, let reqId = self.pendingPrintReqId else { return }
        cleanupPrintWebView()
        resolve(reqId: reqId, ok: false, payload: ["message": error.localizedDescription])
    }

    private func cleanupPrintWebView() {
        printWebView?.removeFromSuperview()
        printWebView = nil
        pendingPrintReqId = nil
    }

    private func resolve(reqId: String, ok: Bool, payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let safeId = reqId.replacingOccurrences(of: "'", with: "")
        let js = "window.__onNativeResult && window.__onNativeResult('\(safeId)', \(ok ? "true" : "false"), \(json));"
        DispatchQueue.main.async {
            self.mainWebView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

struct MainWebView: UIViewRepresentable {
    let url: URL
    let bridge: KakuyomuBridge

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        config.userContentController.add(bridge, name: "kakuyomuBridge")
        config.allowsInlineMediaPlayback = true

        let webView = WKWebView(frame: .zero, configuration: config)
        // iPadOS 상·하단 자동 인셋과 CSS safe-area의 중복/겹침 방지
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.965, green: 0.957, blue: 0.937, alpha: 1.0)
        webView.scrollView.backgroundColor = webView.backgroundColor

        webView.uiDelegate = bridge
        bridge.mainWebView = webView

        var req = URLRequest(url: url)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        webView.load(req)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct KakuyomuLoginSheet: View {
    let bridge: KakuyomuBridge
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            KakuyomuLoginWebView()
                .navigationTitle("카쿠요무 로그인")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("닫기") { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("완료") { dismiss() }
                    }
                }
        }
    }
}

struct KakuyomuLoginWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // 메인 앱/추출기와 동일한 쿠키 저장소를 공유해 카쿠요무 넥스트 세션 유지
        config.websiteDataStore = WKWebsiteDataStore.default()
        let webView = WKWebView(frame: .zero, configuration: config)
        if let url = URL(string: "https://kakuyomu.jp/login") {
            webView.load(URLRequest(url: url))
        }
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

final class KakuyomuEpisodeFetcher: NSObject, WKNavigationDelegate {
    private var webView: WKWebView?
    private var completion: ((Result<[String: Any], Error>) -> Void)?
    private var mode: String = "episode"

    func fetch(url: URL, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        self.mode = "episode"
        self.completion = completion

        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: config)
        wv.navigationDelegate = self
        self.webView = wv
        wv.load(URLRequest(url: url))
    }

    func fetchToc(url: URL, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        self.mode = "toc"
        self.completion = completion

        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: config)
        wv.navigationDelegate = self
        self.webView = wv
        wv.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) {
            let js: String
            if self.mode == "toc" {
                js = """
                (() => {
                  const workId = (location.pathname.split('/works/')[1] || '').split('/')[0];
                  const workEl = document.querySelector('#workTitle a, h1 a, h1');
                  let workTitle = workEl ? (workEl.textContent || '').trim() : document.title;
                  const episodes = [];

                  // 1순위: Next.js __NEXT_DATA__의 __APOLLO_STATE__에서 접힌 회차까지 전체(예: 91화) 추출
                  try {
                    const nd = document.getElementById('__NEXT_DATA__');
                    if (nd && nd.textContent) {
                      const json = JSON.parse(nd.textContent);
                      const apollo = (json.props && json.props.pageProps && json.props.pageProps.__APOLLO_STATE__) || {};
                      const workObj = apollo['Work:' + workId];
                      if (workObj && workObj.title) workTitle = workObj.title;
                      const tocRefs = (workObj && workObj.tableOfContents) || [];
                      let globalEp = 0;
                      let chIdx = 0;
                      tocRefs.forEach(ref => {
                        const toc = apollo[ref.__ref] || ref;
                        if (!toc) return;
                        let chTitle = '';
                        if (toc.chapter && toc.chapter.__ref && apollo[toc.chapter.__ref]) {
                          chTitle = (apollo[toc.chapter.__ref].title || '').trim();
                        }
                        if (chTitle) chIdx += 1;
                        const epRefs = toc.episodeUnions || [];
                        epRefs.forEach((epRef, idx) => {
                          const ep = apollo[epRef.__ref] || epRef;
                          if (!ep || !ep.id) return;
                          globalEp += 1;
                          episodes.push({
                            url: 'https://kakuyomu.jp/works/' + workId + '/episodes/' + ep.id,
                            title: (ep.title || ('Episode ' + globalEp)).trim(),
                            chapterTitle: chTitle,
                            chapterIndex: chTitle ? chIdx : 0,
                            episodeIndex: globalEp,
                            globalIndex: globalEp,
                            isFirstInChapter: idx === 0 && chTitle.length > 0
                          });
                        });
                      });
                    }
                  } catch (e) {}

                  // 2순위: __NEXT_DATA__가 없거나 비어 있으면 DOM 폴백
                  if (episodes.length === 0) {
                    const seen = new Set();
                    let globalEp = 0;
                    document.querySelectorAll('a[href*="/works/"][href*="/episodes/"]').forEach(a => {
                      const href = a.href.split('#')[0];
                      if (seen.has(href)) return;
                      seen.add(href);
                      globalEp += 1;
                      episodes.push({
                        url: href,
                        title: (a.textContent || '').trim() || ('Episode ' + globalEp),
                        chapterTitle: '',
                        chapterIndex: 0,
                        episodeIndex: globalEp,
                        globalIndex: globalEp,
                        isFirstInChapter: false
                      });
                    });
                  }

                  return { workTitle, episodes };
                })();
                """
            } else {
                js = """
            (() => {
              const titleEl = document.querySelector('.widget-episodeTitle, h1');
              const workEl = document.querySelector('.contentMain-header-workTitle a, #contentMain-header-workTitle');
              const bodyEl = document.querySelector('.widget-episodeBody, .js-episode-body');
              const prevEl = document.querySelector('a#contentMain-readPreviousEpisode, a[data-link-type="previous-episode"]');
              const nextEl = document.querySelector('a#contentMain-readNextEpisode, a[data-link-type="next-episode"]');

              const paragraphs = [];
              if (bodyEl) {
                const nodes = bodyEl.querySelectorAll('p');
                if (nodes.length > 0) {
                  nodes.forEach(p => {
                    const clone = p.cloneNode(true);
                    clone.querySelectorAll('rt, rp').forEach(r => r.remove());
                    paragraphs.push(clone.textContent || '');
                  });
                } else {
                  paragraphs.push(...(bodyEl.innerText || '').split(String.fromCharCode(10)));
                }
              }

              const bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
              const needsLogin = !bodyEl || (paragraphs.join('').trim().length === 0 && (
                location.pathname.includes('login') ||
                bodyText.includes('ログイン') ||
                bodyText.includes('ネクスト')
              ));

              const chapEl = document.querySelector('.widget-toc-chapterTitle, .chapterTitle, .contentMain-header-chapterTitle');
              return {
                url: location.href,
                workTitle: workEl ? (workEl.textContent || '').trim() : '',
                chapterTitle: chapEl ? (chapEl.textContent || '').trim() : '',
                title: titleEl ? (titleEl.textContent || '').trim() : '',
                paragraphs,
                prevUrl: prevEl ? prevEl.href : '',
                nextUrl: nextEl ? nextEl.href : '',
                needsLogin
              };
            })();
            """
            }
            webView.evaluateJavaScript(js) { [weak self] value, error in
                guard let self = self else { return }
                if let error = error {
                    self.finish(.failure(error))
                    return
                }
                guard let dict = value as? [String: Any] else {
                    self.finish(.failure(NSError(domain: "KakuyomuFetcher", code: -1, userInfo: [NSLocalizedDescriptionKey: "페이지 내용을 읽지 못했습니다."])))
                    return
                }
                self.finish(.success(dict))
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(.failure(error))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(.failure(error))
    }

    private func finish(_ result: Result<[String: Any], Error>) {
        let cb = completion
        completion = nil
        webView?.navigationDelegate = nil
        webView = nil
        cb?(result)
    }
}
