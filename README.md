# V1 Timer

WOS SvS 수성 타이머입니다. 상대 집결대장이 솔라(SFC)에 도착하기까지 남은 시간을 모든 접속자에게 실시간으로 똑같이 보여 줍니다. 화면 문구는 한글과 영문을 나란히 씁니다.

## 접속과 권한

비밀번호를 입력해야 들어올 수 있고, 로그인은 3일 동안 유지됩니다.

| 비밀번호 | 역할 | 할 수 있는 것 |
|---|---|---|
| 운영자 | Operator | 게임 시계 보정, 집결 잔여시간·행군시간 설정, 시작·중지 |
| 참가자 | User | 보기만 가능 (설정 카드가 보이지 않음) |

비밀번호는 코드에 넣지 않고 Cloudflare 비밀값으로 둡니다. 비밀번호를 바꾸면 그 비밀번호로 들어온 사람은 다시 입력해야 합니다.

```sh
pnpm exec wrangler secret put OPERATOR_PASSWORD
pnpm exec wrangler secret put PARTICIPANT_PASSWORD
pnpm exec wrangler secret put SESSION_SECRET   # 쿠키 서명용 무작위 값
```

## 구성

| 경로 | 내용 |
|---|---|
| `public/index.html` | V1 Timer 화면 (Now · 남은 시간 · 상대 집결 설정) |
| `public/legacy.html` | 이전 화면 (`/legacy`) |
| `public/fonts/` | D2Coding 웹폰트 (화면에 쓰는 글자만 남긴 것, SIL OFL) |
| `public/voice/defense.*` | 이전 화면용 한글 안내 음성 |
| `public/voice/defense-ko.*`, `defense-en.*` | 새 안내 음성 (한글·영문, 1.2배속, 마지막 음절이 정각) — 화면 연결 전 |
| `voice-src/`, `voice-src-en/` | 안내 음성 원본 녹음과 문구별로 자른 음성 (Gemini TTS, Callirrhoe) |
| `src/worker.js` | Cloudflare Worker: 로그인, 서버 시각(`/api/time`), 실시간 동기화(`/api/ws`) |
| `wrangler.jsonc` | Cloudflare 배포 설정 |

## 동작 방식

- **방**: 주소에 `?room=이름`을 붙이면 그 방에 들어갑니다. 없으면 `main` 방입니다. 방 하나를 Durable Object 하나가 맡습니다.
- **동기화**: 접속하면 방 상태 전체(`init`)를 받고, 이후에는 바뀐 값(`patch`)만 웹소켓으로 주고받습니다. 서버는 운영자가 보낸 변경만, 허용된 항목만 저장합니다.
- **시간**: 도착 시각을 절대 시각으로 공유하고, 각 기기가 서버 시각으로 자기 시계를 보정해 남은 시간을 계산합니다. 게임 시계와의 차이는 운영자가 보정값으로 맞춥니다.

## 실행

[Node.js](https://nodejs.org)와 [pnpm](https://pnpm.io)이 필요합니다. 로컬 테스트용 비밀번호는 `.dev.vars` 파일에 둡니다(저장소에 올라가지 않음).

```sh
pnpm install
pnpm dev       # http://localhost:8787
pnpm deploy    # Cloudflare 배포 (먼저 pnpm exec wrangler login)
```

서비스를 잠시 내리려면 `wrangler.jsonc`에서 `"workers_dev": false`로 바꾼 뒤 다시 배포합니다.
