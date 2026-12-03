# V1 Timer

WOS SvS 수성 타이머입니다. 거의 동시에 들어오는 집결(기본 10개, 운영자가 최대 30개까지 추가)이 솔라(SFC)에 도착하는 순서, 남은 시간, 앞 집결과의 틈(gap)을 모든 접속자에게 실시간으로 똑같이 보여 줍니다. 수비 병력은 이 카운트를 듣고 자기 행군시간에 맞춰 출발합니다.

- 운영자(1~2명): 아래쪽 `Setup` 표에서 R1~R10(필요하면 `+ Add rally`로 최대 R30)마다 집결장 이름, 행군시간(±1), 소속(Enemy · State · Hold)을 미리 정합니다. 순서는 R번호 양옆의 −/+로 한 칸씩, 또는 R번호를 눌러 옮길 번호를 고르면 바뀌고, 이름·소속·행군시간과 진행 중인 타이머가 함께 옮겨집니다. 맨 앞 체크박스를 켠 집결만 위쪽 `Rallying` 목록에 R번호 순서로 나옵니다(이름을 넣으면 자동으로 켜짐). 집결이 열리면 위쪽 `Rallying` 목록에서 Start를 누르고, 게임 화면의 집결 시간에 맞춰 ±10/±1/±0.1초로 보정합니다. 시작값(기본 5:00)은 Setup 아래에서 한 번에 정합니다.
- 운영자도 접속하면 사용자 화면부터 보입니다. 왼쪽 아래 알약을 누르면 운영자 화면과 사용자 화면이 서로 바뀝니다.
- 소속: Enemy(상대), State(같은 서버 우호 연맹, 초록), Hold(우리 서버에서 점령하기로 한 연맹, 파랑). 큰 Next 타이머·음성·Gap은 Enemy 집결만 따릅니다.
- 참가자: 접기 메뉴 `Rallying`에서 진행 중인 집결(집결 남은 시간, 출발 후에는 도착까지 남은 시간)을 보고 게임과 다르면 운영자에게 알립니다.
- 음성(영어, 1.2배속): 가장 먼저 도착하는 Enemy 집결 기준으로 59~30, 10~1을 읽고 도착마다 띵. "Rally departure!"는 첫 집결과, 앞 집결과 도착 틈이 5초 이상인 집결에만. 그 밖에 "Timer set", "Timing edited.", "Switching! Switching!".

## 접속과 권한

비밀번호를 입력해야 들어올 수 있고, 로그인은 3일 동안 유지됩니다. 화면 오른쪽 아래 `Log out` 버튼(휴대폰은 아이콘)을 두 번 누르면 그 기기에서 로그아웃됩니다.

| 비밀번호 | 역할 | 할 수 있는 것 |
|---|---|---|
| 운영자 | Operator | 게임 시계 보정, 집결 잔여시간·행군시간 설정, 시작·중지 |
| 참가자 | User | 보기만 가능 (설정 카드가 보이지 않음) |

비밀번호는 코드에 넣지 않고 Cloudflare 비밀값으로 둡니다. 비밀번호를 바꾸면 그 비밀번호로 들어온 사람은 다시 입력해야 합니다.

참가자 비밀번호는 운영자가 화면의 `Participant password` 카드에서 새 비밀번호를 넣어 바꿀 수 있습니다(두 번 눌러 확정, 최소 4자). 바꾸면 접속 중인 참가자는 바로 로그인 화면으로 돌아갑니다. 화면에서 정한 값은 해시로만 서버(Durable Object `@config`)에 저장되고, 그 전까지는 `PARTICIPANT_PASSWORD` 비밀값을 씁니다. 운영자 비밀번호는 화면에서 바꿀 수 없습니다.

```sh
pnpm exec wrangler secret put OPERATOR_PASSWORD
pnpm exec wrangler secret put PARTICIPANT_PASSWORD
pnpm exec wrangler secret put SESSION_SECRET   # 쿠키 서명용 무작위 값
```

## 구성

| 경로 | 내용 |
|---|---|
| `public/index.html` | V1 Timer 화면 (Now · Switching · Rallying · Next · Arrivals · Setup). PC(폭 1100px 이상) 운영자는 왼쪽 조작 영역 + 오른쪽 공용 화면 |
| `public/guide.html` | 사용 가이드 (`/guide`, 로그인 없이 열림, 브라우저 언어에 따라 한국어·영어) |
| `public/legacy.html` | 이전 화면 (`/legacy`) |
| `public/fonts/` | D2Coding 웹폰트 (화면에 쓰는 글자만 남긴 것, SIL OFL) |
| `public/voice/defense.*` | 이전 화면용 한글 안내 음성 |
| `public/voice/defense-en.*` | 영문 카운트 음성 묶음 (1.2배속, 마지막 음절이 정각) |
| `public/voice/*-en.wav` | Timer set · Timing edited · Rally departure · Switching 안내 |
| `public/voice/defense-ko.*` | 한글 카운트 음성 묶음 (현재 화면에서는 쓰지 않음) |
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
