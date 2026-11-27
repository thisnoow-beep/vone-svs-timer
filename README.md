# VONE SvS 타이머

WOS SvS 수성·공성 타임라인 타이머입니다. 같은 방에 접속한 사람은 누구나 조작할 수 있고, 조작 내용은 모든 접속자 화면에 실시간으로 반영됩니다. 수성 쪽은 상대 집결대장 도착까지 남은 시간을 음성으로 안내합니다.

## 구성

| 경로 | 내용 |
|---|---|
| `public/index.html` | 타이머 페이지 (단일 HTML) |
| `public/voice/` | 수성 안내 음성 묶음 (`defense.wav`)과 구간 정보 (`defense.json`) |
| `src/worker.js` | Cloudflare Worker: 서버 시각(`/api/time`), 실시간 동기화(`/api/ws`) |
| `wrangler.jsonc` | Cloudflare 배포 설정 |
| `voice-src/raw/all.wav` | 수성 안내 음성 원본 (Gemini TTS, Callirrhoe 목소리, 한 번에 생성한 녹음) |
| `voice-src/defense/` | 원본에서 잘라 낸 문구별 음성 66개. `public/voice/defense.wav`는 이 파일들을 이어 붙인 것 |

## 동작 방식

- **방**: 주소에 `?room=이름`을 붙이면 그 방에 들어갑니다. 없으면 `main` 방에 들어갑니다. 방 하나를 Durable Object 하나가 맡습니다.
- **동기화**: 접속하면 방 상태 전체(`init`)를 받고, 이후에는 바뀐 값(`patch`)만 웹소켓으로 주고받습니다. 서버는 허용된 키만 저장합니다.
- **시간**: 일정은 절대 시각으로 공유합니다. 각 기기가 서버 시각으로 자기 시계를 보정한 뒤 남은 시간을 계산합니다.
- **음성**: 기기마다 화면의 소리 버튼을 한 번 눌러야 재생됩니다(브라우저 자동 재생 정책).

## 실행

[Node.js](https://nodejs.org)와 [pnpm](https://pnpm.io)이 필요합니다.

```sh
pnpm install
pnpm dev       # http://localhost:8787
```

배포하려면 Cloudflare 계정이 있어야 합니다.

```sh
pnpm exec wrangler login
pnpm deploy
```

서비스를 잠시 내리려면 `wrangler.jsonc`에서 `"workers_dev": false`로 바꾼 뒤 다시 배포합니다.
