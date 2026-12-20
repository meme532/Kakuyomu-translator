# 카쿠요무 AI 리더 (iPadOS `.ipa` + Netlify)

## 1. Netlify에 `index.html` 올리기
1. https://app.netlify.com/drop 에 접속해 `index.html`이 들어 있는 폴더(예: `web` 폴더)를 드래그해 배포합니다.
2. 발급된 주소(예: `https://my-kakuyomu.netlify.app`)를 복사합니다.

## 2. GitHub 저장소 만들기 & Netlify 주소 연결
1. GitHub에 새 저장소를 만듭니다.
2. 압축을 푼 폴더 안의 모든 파일(`.github/workflows/build-ipa.yml` 포함)을 업로드합니다.
3. `Sources/AppConfig.swift` 파일을 열어 아래 한 줄을 내 Netlify 주소로 바꿉니다.
   ```swift
   static let webAppURL = URL(string: "https://YOUR-SITE.netlify.app")!
   ```

## 3. GitHub Actions에서 `.ipa` 다운로드 & Feather 설치
1. GitHub 저장소 상단 **Actions** 탭으로 이동합니다.
2. **Build Unsigned IPA (for Feather)** 실행이 끝나면 하단 **Artifacts**에서 `KakuyomuReader-ipa`를 내려받아 압축을 풉니다.
3. 나온 `KakuyomuReader.ipa` 파일을 아이패드로 옮긴 뒤 **Feather**로 서명해 설치합니다.

## 4. 이후 수정하는 법 (재설치 불필요)
- UI, 테마, 프롬프트, 번역 로직을 수정할 때는 **Netlify의 `index.html`만 다시 업로드**하면 앱을 다시 켰을 때 즉시 반영됩니다.
- `.ipa`를 다시 빌드할 필요는 네이티브 브릿지(로그인/본문 추출 등) 코드를 바꿀 때뿐입니다.

## 참고
- AI API 키(Gemini 기본, OpenAI/호환 API, Claude 지원)는 기기 내부 `localStorage`에만 저장됩니다.
- 카쿠요무 넥스트 회차는 본인의 구독 계정으로 인앱 로그인 후 조회할 수 있습니다.
