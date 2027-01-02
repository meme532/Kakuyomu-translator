import SwiftUI
import UIKit
import WebKit

final class KakuyomuBridge: NSObject, ObservableObject, WKScriptMessageHandler, WKUIDelegate {
    struct DeviceJob: Identifiable {
        let id = UUID()
        let request: String
        let source: [String]
    }
    @Published var deviceJob: DeviceJob?

    @MainActor func finishTranslation(_ job: DeviceJob, results: [String], error: String? = nil) {
        guard deviceJob?.id == job.id else { return }
        deviceJob = nil
        if let error = error {
            resolve(reqId: job.request, ok: false, payload: ["message": error])
        } else {
            resolve(reqId: job.request, ok: true, payload: ["translations": results])
        }
    }

    @Published var showLoginSheet = false
    weak var mainWebView: WKWebView?

    private var pendingLoginReqId: String?
    private var fetcher: KakuyomuEpisodeFetcher?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "kakuyomuBridge",
              let body = message.body as? [String: Any],
              let reqId = body["id"] as? String,
              let action = body["action"] as? String else {
            return
        }

        switch action {
        case "translateJapanese":
            guard message.frameInfo.isMainFrame, message.webView === mainWebView,
                  let page = message.frameInfo.request.url ?? message.webView?.url,
                  page.scheme == "https", page.host == AppConfig.webAppURL.host,
                  (page.path == "/Kakuyomu-translator/web" || page.path.hasPrefix("/Kakuyomu-translator/web/")),
                  reqId.range(of: "^req_[0-9]+$", options: .regularExpression) != nil,
                  let texts = body["texts"] as? [String], !texts.isEmpty,
                  texts.count <= 20, texts.allSatisfy({ $0.utf8.count <= 32000 }) else {
                return
            }
            guard #available(iOS 18.0, *) else {
                resolve(reqId: reqId, ok: false, payload: ["message":"Apple 번역은 iOS 18 이상에서 지원됩니다."])
                return
            }
            guard deviceJob == nil else {
                resolve(reqId: reqId, ok: false, payload: ["message":"Apple 번역 진행 중"])
                return
            }
            deviceJob = DeviceJob(request: reqId, source: texts)

        case "openLogin":
            pendingLoginReqId = reqId
            DispatchQueue.main.async {
                self.showLoginSheet = true
            }

        case "checkLogin":
            checkLoginCookie { loggedIn in
                self.resolve(reqId: reqId, ok: true, payload: ["loggedIn": loggedIn])
            }

        case "getKakuyomuCookie":
            let copyToClipboard = (body["copy"] as? Bool) ?? false
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                let matched = cookies.filter { cookie in
                    let domain = cookie.domain.lowercased()
                    return domain == "kakuyomu.jp" || domain.hasSuffix(".kakuyomu.jp")
                }
                let header = matched
                    .sorted { $0.name < $1.name }
                    .map { "\($0.name)=\($0.value)" }
                    .joined(separator: "; ")
                DispatchQueue.main.async {
                    if copyToClipboard && !header.isEmpty {
                        UIPasteboard.general.string = header
                    }
                    self.resolve(reqId: reqId, ok: true, payload: [
                        "cookie": header,
                        "count": matched.count,
                        "copied": copyToClipboard && !header.isEmpty
                    ])
                }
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
            let title = (body["title"] as? String) ?? "카쿠요무 번역본"
            let pdfDoc = body["pdfDoc"] as? [String: Any]
            let fallbackHtml = (body["html"] as? String) ?? ""
            DispatchQueue.main.async {
                guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
                      let rootVC = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
                    self.resolve(reqId: reqId, ok: false, payload: ["message": "인쇄 화면을 열 수 없습니다."])
                    return
                }

                let safeName = title
                    .replacingOccurrences(of: "/", with: "_")
                    .replacingOccurrences(of: "\\", with: "_")
                    .replacingOccurrences(of: ":", with: "_")
                    .replacingOccurrences(of: "*", with: "_")
                    .replacingOccurrences(of: "?", with: "_")
                    .replacingOccurrences(of: "\"", with: "_")
                let pdfURL = FileManager.default.temporaryDirectory.appendingPathComponent("\(safeName).pdf")

                let pdfData: Data
                if let doc = pdfDoc {
                    pdfData = self.renderNovelPDF(doc: doc)
                } else {
                    // 구버전 web/index.html에서도 <article class="episode" 기준으로 회차별 새 페이지 분할 보장
                    let parts = fallbackHtml.components(separatedBy: "<article class=\"episode\"")
                    var fallbackEps: [[String: Any]] = []
                    if parts.count > 1 {
                        for (idx, raw) in parts.dropFirst().enumerated() {
                            let endClip = raw.components(separatedBy: "</article>").first ?? raw
                            let cleaned = endClip
                                .replacingOccurrences(of: "<[^>]+>", with: "\n", options: .regularExpression)
                                .replacingOccurrences(of: "&nbsp;", with: " ")
                                .replacingOccurrences(of: "&amp;", with: "&")
                                .replacingOccurrences(of: "&lt;", with: "<")
                                .replacingOccurrences(of: "&gt;", with: ">")
                            let lines = cleaned.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                            fallbackEps.append([
                                "num": idx + 1,
                                "chapterTitle": "",
                                "title": lines.first ?? "\(idx + 1)화",
                                "paras": Array(lines.dropFirst())
                            ])
                        }
                    } else {
                        let plain = fallbackHtml.replacingOccurrences(of: "<[^>]+>", with: "\n", options: .regularExpression)
                        fallbackEps.append(["num": 1, "chapterTitle": "", "title": title, "paras": plain.components(separatedBy: "\n")])
                    }
                    pdfData = self.renderNovelPDF(doc: [
                        "title": title,
                        "epRange": fallbackEps.count > 1 ? "총 \(fallbackEps.count)화 수록" : "",
                        "dateStr": "",
                        "episodes": fallbackEps
                    ])
                }

                let printController = UIPrintInteractionController.shared
                let printInfo = UIPrintInfo(dictionary: nil)
                printInfo.outputType = .general
                printInfo.jobName = title
                printController.printInfo = printInfo

                do {
                    try pdfData.write(to: pdfURL, options: .atomic)
                    printController.printingItem = pdfURL
                } catch {
                    printController.printingItem = pdfData
                }

                printController.present(from: rootVC.view.bounds, in: rootVC.view, animated: true) { _, completed, error in
                    if let error = error {
                        self.resolve(reqId: reqId, ok: false, payload: ["message": error.localizedDescription])
                    } else {
                        self.resolve(reqId: reqId, ok: true, payload: ["completed": completed])
                    }
                }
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

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async {
            guard let presenter = self.topPresenter() else {
                completionHandler()
                return
            }
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
            presenter.present(alert, animated: true)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        DispatchQueue.main.async {
            guard let presenter = self.topPresenter() else {
                completionHandler(false)
                return
            }
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
            presenter.present(alert, animated: true)
        }
    }

    private func topPresenter() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let root = scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow })?.rootViewController
            ?? scenes.first?.windows.first?.rootViewController
        var vc = root
        while let presented = vc?.presentedViewController {
            vc = presented
        }
        return vc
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


    /// 순수 UIKit(UIGraphicsPDFRenderer)으로 A4 소설책 PDF를 동기 생성합니다.
    /// WKWebView XPC 인쇄/합성 버그를 완전히 우회하므로 빈 PDF가 절대 발생하지 않습니다.
    private func renderNovelPDF(doc: [String: Any]) -> Data {
        let pageW: CGFloat = 595.2
        let pageH: CGFloat = 841.8
        let pageRect = CGRect(x: 0, y: 0, width: pageW, height: pageH)
        let marginX: CGFloat = 54.0
        let marginTop: CGFloat = 56.0
        let marginBottom: CGFloat = 58.0
        let contentW: CGFloat = pageW - marginX * 2
        let maxY: CGFloat = pageH - marginBottom

        let sage = UIColor(red: 61.0/255.0, green: 107.0/255.0, blue: 86.0/255.0, alpha: 1.0)
        let ink = UIColor(red: 28.0/255.0, green: 29.0/255.0, blue: 27.0/255.0, alpha: 1.0)
        let muted = UIColor(red: 107.0/255.0, green: 113.0/255.0, blue: 108.0/255.0, alpha: 1.0)
        let ruleColor = UIColor(red: 217.0/255.0, green: 214.0/255.0, blue: 206.0/255.0, alpha: 1.0)

        func font(_ size: CGFloat, bold: Bool = false) -> UIFont {
            let candidates = bold
                ? ["Pretendard-Bold", "Pretendard-SemiBold", "AppleSDGothicNeo-Bold"]
                : ["Pretendard-Regular", "AppleSDGothicNeo-Regular"]
            for name in candidates {
                if let f = UIFont(name: name, size: size) { return f }
            }
            return bold ? UIFont.boldSystemFont(ofSize: size) : UIFont.systemFont(ofSize: size)
        }

        let bookTitle = (doc["title"] as? String) ?? "카쿠요무 번역본"
        let epRange = (doc["epRange"] as? String) ?? ""
        let dateStr = (doc["dateStr"] as? String) ?? ""
        let episodes = (doc["episodes"] as? [[String: Any]]) ?? []
        let opts = (doc["options"] as? [String: Any]) ?? [:]

        func optCGFloat(_ key: String, default defVal: CGFloat) -> CGFloat {
            if let v = opts[key] as? CGFloat { return v }
            if let v = opts[key] as? Double { return CGFloat(v) }
            if let v = opts[key] as? Int { return CGFloat(v) }
            if let v = opts[key] as? NSNumber { return CGFloat(v.doubleValue) }
            if let s = opts[key] as? String, let d = Double(s) { return CGFloat(d) }
            return defVal
        }

        let optIndent = (opts["indent"] as? Bool) ?? true
        let optFontSize = max(7.5, min(16.0, optCGFloat("fontSize", default: 10.0)))
        let optLineHeight = max(1.2, min(2.6, optCGFloat("lineHeight", default: 1.82)))
        let optAlign: NSTextAlignment = ((opts["align"] as? String) == "left") ? .left : .justified
        let optPageBreak = (opts["pageBreak"] as? Bool) ?? true
        let optIncludeCover = (opts["includeCover"] as? Bool) ?? true
        let optIncludeToc = (opts["includeToc"] as? Bool) ?? false
        let optShowPageNumbers = (opts["showPageNumbers"] as? Bool) ?? true
        let lineHeightMult = max(1.15, optLineHeight / 1.23)

        let renderer = UIGraphicsPDFRenderer(bounds: pageRect)
        return renderer.pdfData { ctx in
            var pageNumber = 0
            func drawPageNumber() {
                guard optShowPageNumbers, pageNumber > 0 else { return }
                let pStyle = NSMutableParagraphStyle()
                pStyle.alignment = .center
                let attrs: [NSAttributedString.Key: Any] = [
                    .font: font(9, bold: false),
                    .foregroundColor: muted,
                    .paragraphStyle: pStyle
                ]
                let numStr = "\(pageNumber)"
                numStr.draw(in: CGRect(x: marginX, y: pageH - 38, width: contentW, height: 18), withAttributes: attrs)
            }

            func newPage(showNumber: Bool = true) {
                ctx.beginPage()
                UIColor.white.setFill()
                UIRectFill(pageRect)
                if showNumber {
                    pageNumber += 1
                    drawPageNumber()
                }
            }

            let centerStyle = NSMutableParagraphStyle()
            centerStyle.alignment = .center
            centerStyle.lineSpacing = 6

            // 1. 표지 페이지 (옵션, 페이지 번호 숨김)
            if optIncludeCover {
                newPage(showNumber: false)
                let eyeStr = NSAttributedString(string: "카쿠요무 번역본", attributes: [
                    .font: font(10.5, bold: true),
                    .foregroundColor: sage,
                    .kern: 1.6,
                    .paragraphStyle: centerStyle
                ])
                eyeStr.draw(in: CGRect(x: marginX, y: 270, width: contentW, height: 24))

                let titleAttr = NSAttributedString(string: bookTitle, attributes: [
                    .font: font(24, bold: true),
                    .foregroundColor: ink,
                    .paragraphStyle: centerStyle
                ])
                let titleRect = titleAttr.boundingRect(
                    with: CGSize(width: contentW - 24, height: 220),
                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                    context: nil
                )
                let titleY: CGFloat = 304
                titleAttr.draw(in: CGRect(x: marginX + 12, y: titleY, width: contentW - 24, height: ceil(titleRect.height) + 8))

                let ruleY = titleY + ceil(titleRect.height) + 28
                sage.setFill()
                UIRectFill(CGRect(x: (pageW - 56) / 2, y: ruleY, width: 56, height: 2))

                let metaText = [epRange, dateStr].filter { !$0.isEmpty }.joined(separator: "  ·  ")
                if !metaText.isEmpty {
                    let metaAttr = NSAttributedString(string: metaText, attributes: [
                        .font: font(10, bold: false),
                        .foregroundColor: muted,
                        .paragraphStyle: centerStyle
                    ])
                    metaAttr.draw(in: CGRect(x: marginX, y: ruleY + 18, width: contentW, height: 24))
                }
            }

            // 2. 목차 페이지 (옵션, 2화 이상일 때)
            if optIncludeToc && episodes.count > 1 {
                newPage(showNumber: true)
                var y = marginTop
                let tocHeader = NSAttributedString(string: "목  차", attributes: [
                    .font: font(14, bold: true),
                    .foregroundColor: sage,
                    .paragraphStyle: centerStyle
                ])
                tocHeader.draw(in: CGRect(x: marginX, y: y, width: contentW, height: 28))
                y += 38
                ruleColor.setFill()
                UIRectFill(CGRect(x: marginX, y: y, width: contentW, height: 1))
                y += 14

                let tocStyle = NSMutableParagraphStyle()
                tocStyle.lineSpacing = 3
                for (idx, ep) in episodes.enumerated() {
                    let num = (ep["num"] as? Int) ?? (idx + 1)
                    let epTitle = (ep["title"] as? String) ?? ""
                    let line = epTitle.isEmpty ? "\(num)화" : "\(num)화   \(epTitle)"
                    let attr = NSAttributedString(string: line, attributes: [
                        .font: font(10, bold: false),
                        .foregroundColor: ink,
                        .paragraphStyle: tocStyle
                    ])
                    let b = attr.boundingRect(
                        with: CGSize(width: contentW, height: 80),
                        options: [.usesLineFragmentOrigin, .usesFontLeading],
                        context: nil
                    )
                    let h = ceil(b.height) + 6
                    if y + h > maxY {
                        newPage(showNumber: true)
                        y = marginTop
                    }
                    attr.draw(in: CGRect(x: marginX, y: y, width: contentW, height: h))
                    y += h
                }
            }

            // 3. 각 회차 (옵션에 따라 새 페이지 시작 또는 연속 배치)
            let leftStyle = NSMutableParagraphStyle()
            leftStyle.alignment = .left
            leftStyle.lineSpacing = 4

            let narrationStyle = NSMutableParagraphStyle()
            narrationStyle.alignment = optAlign
            narrationStyle.firstLineHeadIndent = optIndent ? 12 : 0
            narrationStyle.lineHeightMultiple = lineHeightMult

            let dialogueStyle = NSMutableParagraphStyle()
            dialogueStyle.alignment = optAlign
            dialogueStyle.firstLineHeadIndent = 0
            dialogueStyle.lineHeightMultiple = lineHeightMult

            let bodyFont = font(optFontSize, bold: false)

            var y: CGFloat = marginTop
            for (idx, ep) in episodes.enumerated() {
                if optPageBreak || idx == 0 {
                    newPage(showNumber: true)
                    y = marginTop
                } else {
                    y += 28
                    if y + 96 > maxY {
                        newPage(showNumber: true)
                        y = marginTop
                    }
                }

                let num = (ep["num"] as? Int) ?? (idx + 1)
                let chap = ((ep["chapterTitle"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let epLabelRaw = ((ep["epLabel"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let epLabel = epLabelRaw.isEmpty ? "제 \(num) 화" : epLabelRaw
                let epTitle = ((ep["title"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let paras = (ep["paras"] as? [String]) ?? []

                // 장 제목: 가운데 정렬 + 은은한 강조 배너 (상·하단 세이지 구분선)
                if !chap.isEmpty {
                    let cAttr = NSAttributedString(string: chap, attributes: [
                        .font: font(14.5, bold: true),
                        .foregroundColor: sage,
                        .paragraphStyle: centerStyle
                    ])
                    let cb = cAttr.boundingRect(
                        with: CGSize(width: contentW - 24, height: 140),
                        options: [.usesLineFragmentOrigin, .usesFontLeading],
                        context: nil
                    )
                    let chTextH = ceil(cb.height)
                    let boxH = chTextH + 24
                    let bannerBg = UIColor(red: 244.0/255.0, green: 247.0/255.0, blue: 245.0/255.0, alpha: 1.0)
                    bannerBg.setFill()
                    UIRectFill(CGRect(x: marginX, y: y, width: contentW, height: boxH))
                    sage.setFill()
                    UIRectFill(CGRect(x: marginX, y: y, width: contentW, height: 1.5))
                    UIRectFill(CGRect(x: marginX, y: y + boxH - 1.5, width: contentW, height: 1.5))
                    cAttr.draw(in: CGRect(x: marginX + 12, y: y + 12, width: contentW - 24, height: chTextH + 4))
                    y += boxH + 20
                }

                if !epLabel.isEmpty {
                    let numAttr = NSAttributedString(string: epLabel, attributes: [
                        .font: font(10.5, bold: true),
                        .foregroundColor: sage,
                        .kern: 1.0,
                        .paragraphStyle: leftStyle
                    ])
                    numAttr.draw(in: CGRect(x: marginX, y: y, width: contentW, height: 18))
                    y += epTitle.isEmpty ? 22 : 19
                }

                if !epTitle.isEmpty {
                    let tAttr = NSAttributedString(string: epTitle, attributes: [
                        .font: font(15, bold: true),
                        .foregroundColor: ink,
                        .paragraphStyle: leftStyle
                    ])
                    let tb = tAttr.boundingRect(
                        with: CGSize(width: contentW, height: 120),
                        options: [.usesLineFragmentOrigin, .usesFontLeading],
                        context: nil
                    )
                    let th = ceil(tb.height) + 4
                    tAttr.draw(in: CGRect(x: marginX, y: y, width: contentW, height: th))
                    y += th + 8
                }

                ruleColor.setFill()
                UIRectFill(CGRect(x: marginX, y: y, width: contentW, height: 1))
                y += 18

                for rawPara in paras {
                    let p = rawPara.trimmingCharacters(in: .whitespacesAndNewlines)
                    if p.isEmpty {
                        y += 10
                        if y > maxY {
                            newPage(showNumber: true)
                            y = marginTop
                        }
                        continue
                    }

                    let firstChar = p.first.map { String($0) } ?? ""
                    let isDialogue = "「『“\"'([―…-".contains(firstChar)
                    let attrs: [NSAttributedString.Key: Any] = [
                        .font: bodyFont,
                        .foregroundColor: ink,
                        .paragraphStyle: isDialogue ? dialogueStyle : narrationStyle
                    ]
                    let attr = NSAttributedString(string: p, attributes: attrs)
                    let b = attr.boundingRect(
                        with: CGSize(width: contentW, height: .greatestFiniteMagnitude),
                        options: [.usesLineFragmentOrigin, .usesFontLeading],
                        context: nil
                    )
                    let h = ceil(b.height) + 2

                    if y + h <= maxY {
                        attr.draw(in: CGRect(x: marginX, y: y, width: contentW, height: h))
                        y += h + 6
                    } else if h <= (maxY - marginTop) {
                        newPage(showNumber: true)
                        y = marginTop
                        attr.draw(in: CGRect(x: marginX, y: y, width: contentW, height: h))
                        y += h + 6
                    } else {
                        let words = p.components(separatedBy: " ")
                        var chunk = ""
                        for w in words {
                            let cand = chunk.isEmpty ? w : "\(chunk) \(w)"
                            let ca = NSAttributedString(string: cand, attributes: attrs)
                            let cb = ca.boundingRect(
                                with: CGSize(width: contentW, height: .greatestFiniteMagnitude),
                                options: [.usesLineFragmentOrigin, .usesFontLeading],
                                context: nil
                            )
                            if y + ceil(cb.height) + 2 > maxY && !chunk.isEmpty {
                                let drawA = NSAttributedString(string: chunk, attributes: attrs)
                                let db = drawA.boundingRect(
                                    with: CGSize(width: contentW, height: .greatestFiniteMagnitude),
                                    options: [.usesLineFragmentOrigin, .usesFontLeading],
                                    context: nil
                                )
                                drawA.draw(in: CGRect(x: marginX, y: y, width: contentW, height: ceil(db.height) + 2))
                                newPage(showNumber: true)
                                y = marginTop
                                chunk = w
                            } else {
                                chunk = cand
                            }
                        }
                        if !chunk.isEmpty {
                            let drawA = NSAttributedString(string: chunk, attributes: attrs)
                            let db = drawA.boundingRect(
                                with: CGSize(width: contentW, height: .greatestFiniteMagnitude),
                                options: [.usesLineFragmentOrigin, .usesFontLeading],
                                context: nil
                            )
                            let dh = ceil(db.height) + 2
                            drawA.draw(in: CGRect(x: marginX, y: y, width: contentW, height: dh))
                            y += dh + 6
                        }
                    }
                }
            }
        }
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
        if #available(iOS 18.0, *) {
            config.userContentController.addUserScript(WKUserScript(source: "window.kakuAppleTranslation = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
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
                  // 노벨업+ (novelup.plus) 목차 파싱
                  if (location.hostname.includes('novelup.plus')) {
                    const workTitle = (document.querySelector('h1.novel_title, h1, .story_title')?.textContent || document.title || '').trim();
                    const seen = new Set();
                    const episodes = [];
                    document.querySelectorAll('a[href*="/story/"]').forEach(a => {
                      const href = a.href || '';
                      if (!/\\/story\\/\\d+\\/\\d+/i.test(href) || seen.has(href)) return;
                      seen.add(href);
                      const title = (a.textContent || '').replace(/\\s+/g, ' ').trim();
                      if (!title) return;
                      episodes.push({ url: href, title, chapterTitle: '', episodeIndex: episodes.length + 1 });
                    });
                    return { workTitle, episodes, totalCount: episodes.length, source: 'novelup' };
                  }
                  // 알파폴리스 (alphapolis.co.jp) 목차 파싱
                  if (location.hostname.includes('alphapolis.co.jp')) {
                    const workTitle = (document.querySelector('h1.title, h2.title, h1')?.textContent || document.title || '').trim();
                    const seen = new Set();
                    const episodes = [];
                    let curChap = '';
                    const container = document.querySelector('.episodes, .content-main, body');
                    if (container) {
                      container.querySelectorAll('.chapter-title, a[href*="/episode/"]').forEach(el => {
                        if (el.classList && el.classList.contains('chapter-title')) {
                          curChap = (el.textContent || '').replace(/\\s+/g, ' ').trim();
                          return;
                        }
                        const href = el.href || '';
                        if (!/\\/episode\\/\\d+/i.test(href) || seen.has(href)) return;
                        seen.add(href);
                        const titleEl = el.querySelector('.title') || el;
                        const title = (titleEl.textContent || '').replace(/\\s+/g, ' ').trim();
                        if (!title) return;
                        episodes.push({ url: href, title, chapterTitle: curChap, episodeIndex: episodes.length + 1 });
                      });
                    }
                    return { workTitle, episodes, totalCount: episodes.length, source: 'alphapolis' };
                  }
                  // 소설가가 되자(나로우: ncode/novel18.syosetu.com) 목차 파싱
                  if (location.hostname.includes('syosetu.com')) {
                    const ncodeM = location.pathname.match(/^\\/([a-z0-9]+)/i);
                    const ncode = ncodeM ? ncodeM[1].toLowerCase() : '';
                    const baseHost = location.origin;
                    const titleEl = document.querySelector('.p-novel__title, .novel_title, h1');
                    const workTitle = titleEl ? (titleEl.textContent || '').trim() : ncode;
                    const episodes = [];
                    const seen = new Set();
                    let globalEp = 0;
                    let chIdx = 0;
                    let lastCh = '';

                    const parseDoc = (doc) => {
                      const container = doc.querySelector('.p-eplist, .index_box') || doc;
                      const nodes = container.querySelectorAll('.p-eplist__chapter-title, .chapter_title, .p-eplist__subtitle, .subtitle a');
                      nodes.forEach(node => {
                        if (node.classList.contains('p-eplist__chapter-title') || node.classList.contains('chapter_title')) {
                          const ct = (node.textContent || '').replace(/\\s+/g, ' ').trim();
                          if (ct) { lastCh = ct; chIdx += 1; }
                          return;
                        }
                        const a = node.tagName === 'A' ? node : node.querySelector('a');
                        if (!a) return;
                        const rawHref = a.getAttribute('href') || '';
                        const em = rawHref.match(/^\\/([a-z0-9]+)\\/(\\d+)\\/?$/i) || (a.href || '').match(/\\/([a-z0-9]+)\\/(\\d+)\\/?$/i);
                        if (!em) return;
                        const fullUrl = baseHost + '/' + em[1].toLowerCase() + '/' + em[2] + '/';
                        if (seen.has(fullUrl)) return;
                        seen.add(fullUrl);
                        globalEp += 1;
                        const isFirst = lastCh.length > 0 && (episodes.length === 0 || episodes[episodes.length - 1].chapterTitle !== lastCh);
                        episodes.push({
                          url: fullUrl,
                          title: (a.textContent || '').replace(/\\s+/g, ' ').trim() || ('Episode ' + globalEp),
                          chapterTitle: lastCh,
                          chapterIndex: lastCh ? chIdx : 0,
                          episodeIndex: globalEp,
                          globalIndex: globalEp,
                          isFirstInChapter: isFirst
                        });
                      });
                    };

                    parseDoc(document);
                    return { workTitle, episodes };
                  }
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
                      const tocRefs = (workObj && (workObj.tableOfContentsV2 || workObj.tableOfContents)) || [];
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
                    const links = document.querySelectorAll('.widget-toc-episode a[href*="/episodes/"], a[href*="/works/"][href*="/episodes/"]');
                    links.forEach(a => {
                      const href = a.href.split('#')[0].split('?')[0];
                      if (seen.has(href)) return;
                      const rawTxt = (a.textContent || '').replace(/\\s+/g, ' ').trim();
                      if (/\\d+\\s*(?:秒|分|時間|日|週間|か月|ヶ月|年)前/.test(rawTxt)) return;
                      seen.add(href);
                      const cleanTxt = rawTxt
                        .replace(/\\s*\\d{4}年\\d{1,2}月\\d{1,2}日\\s*公開\\s*$/g, '')
                        .replace(/\\s*公開\\s*$/g, '')
                        .trim();
                      globalEp += 1;
                      episodes.push({
                        url: href,
                        title: cleanTxt || ('Episode ' + globalEp),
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
              // Preserve author-supplied readings separately. Paragraph text and offsets stay unchanged.
              function rubyHints(nodes) {
                const pairs = [];
                const seen = new Set();
                for (const root of nodes) {
                  if (!root) continue;
                  for (const r of root.querySelectorAll('ruby')) {
                    if (pairs.length >= 100) return pairs;
                    const copy = r.cloneNode(true);
                    const reading = Array.from(copy.querySelectorAll('rt'), el => el.textContent.trim()).join('');
                    copy.querySelectorAll('rt, rp').forEach(el => el.remove());
                    const base = copy.textContent.trim();
                    if (!base || !reading || base.length > 40 || reading.length > 60) continue;
                    const id = JSON.stringify([base,reading]);
                    if (!seen.has(id)) { pairs.push([base,reading]); seen.add(id); }
                  }
                }
                return pairs;
              }
              // 노벨업+ (novelup.plus) 본문 파싱
              if (location.hostname.includes('novelup.plus')) {
                const title = (document.querySelector('.episode_title, h1.novel_title, h1')?.textContent || document.title || '').trim();
                const workTitle = (document.querySelector('.novel_title a, .story_title a, header a[href*="/story/"]')?.textContent || '').trim();
                const bodyEl = document.querySelector('#episode_body, .episode_body, .novel_body, article');
                const paras = [];
                if (bodyEl) {
                  bodyEl.innerHTML.split(/<br\\s*\\/?>|\\n/i).forEach(chunk => {
                    const tmp = document.createElement('div');
                    tmp.innerHTML = chunk;
                    const t = (tmp.textContent || '').replace(/\\u00a0/g, ' ').trim();
                    if (t) paras.push(t);
                  });
                }
                const nextA = document.querySelector('a[rel="next"], .next_episode a, a.next');
                const prevA = document.querySelector('a[rel="prev"], .prev_episode a, a.prev');
                return { title, workTitle, paragraphs: paras, rubyHints: rubyHints([bodyEl]), nextUrl: nextA ? nextA.href : '', prevUrl: prevA ? prevA.href : '', url: location.href };
              }
              // 알파폴리스 (alphapolis.co.jp) 본문 파싱
              if (location.hostname.includes('alphapolis.co.jp')) {
                const title = (document.querySelector('h2.episode-title, h1.title, h1')?.textContent || document.title || '').trim();
                const workTitle = (document.querySelector('.novel-title a, .content-header a, h1.title')?.textContent || '').trim();
                const bodyEl = document.querySelector('#novelBody, .novel-body, .text-body, article');
                const paras = [];
                if (bodyEl) {
                  const pNodes = bodyEl.querySelectorAll('p');
                  if (pNodes.length) {
                    pNodes.forEach(p => {
                      const t = (p.textContent || '').replace(/\\u00a0/g, ' ').trim();
                      if (t) paras.push(t);
                    });
                  } else {
                    bodyEl.innerHTML.split(/<br\\s*\\/?>|\\n/i).forEach(chunk => {
                      const tmp = document.createElement('div');
                      tmp.innerHTML = chunk;
                      const t = (tmp.textContent || '').replace(/\\u00a0/g, ' ').trim();
                      if (t) paras.push(t);
                    });
                  }
                }
                const nextA = document.querySelector('a.next-episode, a[rel="next"]');
                const prevA = document.querySelector('a.prev-episode, a[rel="prev"]');
                return { title, workTitle, paragraphs: paras, rubyHints: rubyHints([bodyEl]), nextUrl: nextA ? nextA.href : '', prevUrl: prevA ? prevA.href : '', url: location.href };
              }
              // 소설가가 되자(나로우: ncode/novel18.syosetu.com) 본문 파싱
              if (location.hostname.includes('syosetu.com')) {
                const titleEl = document.querySelector('.p-novel__title--rensai, .p-novel__title, .novel_subtitle, h1');
                const workEl = document.querySelector('.c-announce a[href^="/n"], .contents1 a, header a[href^="/n"]');
                const bodyNodes = document.querySelectorAll('.p-novel__body p, .p-novel__text p, #novel_honbun p');
                const paragraphs = [];
                bodyNodes.forEach(p => {
                  const clone = p.cloneNode(true);
                  clone.querySelectorAll('rt, rp').forEach(r => r.remove());
                  paragraphs.push(clone.textContent || '');
                });
                const prevEl = document.querySelector('.c-pager__item--before, .novel_bn a:first-child');
                const nextEl = document.querySelector('.c-pager__item--next, .novel_bn a:last-child');
                const chapEl = document.querySelector('.chapter_title, .p-eplist__chapter-title');
                const isPrev = prevEl && /\\/[a-z0-9]+\\/\\d+/i.test(prevEl.getAttribute('href') || '');
                const isNext = nextEl && /\\/[a-z0-9]+\\/\\d+/i.test(nextEl.getAttribute('href') || '');
                return {
                  url: location.href,
                  workTitle: workEl ? (workEl.textContent || '').trim() : '',
                  chapterTitle: chapEl ? (chapEl.textContent || '').trim() : '',
                  title: titleEl ? (titleEl.textContent || '').trim() : '',
                  paragraphs,
                  rubyHints: rubyHints(bodyNodes),
                  prevUrl: isPrev ? prevEl.href : '',
                  nextUrl: isNext ? nextEl.href : '',
                  needsLogin: false
                };
              }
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
                rubyHints: rubyHints([bodyEl]),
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
