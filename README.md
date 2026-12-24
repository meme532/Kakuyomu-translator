# 카쿠요무 백그라운드 번역기 (Private 저장소 전용)

아이패드 앱을 꺼 두어도 GitHub Actions(`ubuntu-latest`, Private 저장소 기준 월 2,000분 무료)에서 자동으로 번역하고, **1화 끝날 때마다 저장소로 자동 커밋**해서 끊겨도 바로 이어서 재개할 수 있는 독립 프로젝트입니다.

기존 `Kakuyomu-translator` iPad 앱 저장소와는 완전히 분리되어 있습니다.

## 1. 초기 설정 (최초 1회)
1. GitHub에서 **새 Private 저장소**를 만듭니다 (예: `kakuyomu-bg-translator`).
2. `kakuyomu-bg-translator.zip`을 올린 뒤 Codespaces 터미널에서 아래 명령 실행:
   ```bash
   git pull origin main && Z=$(ls -t *.zip | head -n 1) && unzip -o "$Z" && rm -f *.zip && git add -A && git commit -m "Update project files" && git push
   ```
3. 저장소 **`Settings → Secrets and variables → Actions → New repository secret`** 이동:
   - Name: `GEMINI_API_KEYS`
   - Secret: Gemini API 키 입력 (여러 개면 줄바꿈이나 쉼표 `,`로 구분)

## 2. 사용 방법
1. 저장소 **`Actions → Background Kakuyomu Translator → Run workflow`** 클릭.
2. 입력:
   - `work_url`: 카쿠요무 작품 URL (`https://kakuyomu.jp/works/...`)
   - `start_ep`: 시작 화 (예: `1`)
   - `end_ep`: 끝 화 (예: `20`, `0`이면 마지막 화까지)
   - `model`: 기본 `gemini-3.6-flash`
   - `chunk_chars`: 기본 `3200`
   - `quote_style`: `keep` / `curved` / `straight`
3. 실행 버튼을 누른 뒤 아이패드를 꺼 두셔도 됩니다.
4. 진행 중에도 `translations/<작품ID>/ep_0001.json`처럼 끝난 회차가 실시간으로 커밋되며, 끝나면 통합 **`book.txt`**와 **`book.html`**(인쇄·PDF용)이 생성됩니다.
5. 중간에 멈추거나 할당량 초과로 실패해도 **같은 범위로 다시 실행하면 이미 끝난 화와 번역된 줄은 자동으로 건너뛰고 끊긴 지점부터 재개**합니다.

## 주의
- **일반 무료 회차 전용**입니다. 카쿠요무 넥스트(유료 구독) 회차는 로그인 쿠키가 필요하므로 기존 아이패드 앱을 사용하세요.
- 번역본 저작권 보호를 위해 반드시 **Private(비공개)** 저장소로 유지하세요.
