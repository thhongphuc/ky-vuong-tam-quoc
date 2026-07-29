# Kiến trúc Kỳ Vương Tam Quốc

Tài liệu này mô tả gameplay local, multiplayer Internet đã triển khai bằng Supabase và cách deploy trên Vercel. Các nhận định dịch vụ được kiểm tra ngày 29/07/2026.

## 1. Mục tiêu kỹ thuật

- Chạy ngay trong trình duyệt, không Electron và không lớp giả lập desktop OS.
- Gameplay local không phụ thuộc database, tài khoản hay API key.
- Engine thuần TypeScript, dùng chung được cho UI, AI, test và backend xác thực.
- Giao diện không khóa main thread khi AI cấp cao tính nước.
- Realtime được tách thành adapter. Khi thiếu env, app dùng `BroadcastChannel`; khi có Supabase, app dùng Anonymous Auth, Route Handlers, private Broadcast và Postgres Changes làm fallback.

## 2. Stack

| Lớp | Công nghệ | Vai trò |
| --- | --- | --- |
| Web | Next.js App Router, React, TypeScript | Route, UI và build production |
| Style | Tailwind CSS 4 và CSS token tùy chỉnh | Theme Tam Quốc, responsive, motion |
| Bàn cờ | Canvas 2D và DOM button | Canvas vẽ lưới; DOM giữ quân cờ dễ thao tác và hỗ trợ a11y |
| Engine | TypeScript thuần | Luật, sinh nước, trạng thái ván, ký pháp |
| AI | Negamax alpha-beta trong Web Worker | 5 cấp khó, time budget, cache thế cờ |
| Audio | Web Audio API, Speech Synthesis | Tiếng cạch gỗ, impact và voice Việt |
| Local room | BroadcastChannel, sessionStorage | Đồng bộ hai tab trên cùng origin |
| Production room | Supabase Auth, Postgres, Realtime | Identity, trạng thái chuẩn, private Broadcast, RLS và fallback Postgres Changes |
| Campaign progress | HttpOnly device cookie, HMAC, Postgres | Hợp nhất các ải đã vượt mà không thu IP/MAC |
| Host | Vercel | Next.js web và Route Handlers |

## 3. Cấu trúc thư mục

```text
.
├─ src/
│  ├─ app/
│  │  ├─ api/rooms/                 Tạo/vào phòng, nước đi, reset và chat
│  │  ├─ api/progress/              Hợp nhất tiến độ thiết bị ẩn danh
│  │  ├─ layout.tsx                 Metadata và root layout
│  │  ├─ page.tsx                   Chế độ vượt ải
│  │  ├─ room/[roomId]/page.tsx     Phòng qua link
│  │  └─ globals.css                Toàn bộ visual system và responsive
│  ├─ components/game/
│  │  ├─ GameApp.tsx                Orchestrator gameplay, AI, phòng, chat
│  │  └─ XiangqiBoard.tsx           Canvas board và quân cờ DOM
│  ├─ hooks/
│  │  ├─ useLocalRoom.ts            Adapter realtime local
│  │  └─ useRoom.ts                 Chọn Supabase online hoặc fallback local
│  ├─ lib/
│  │  ├─ game-audio.ts              SFX và voice-over
│  │  ├─ progression.ts             Mở khóa ải, điểm local
│  │  ├─ rooms/                     Protocol và type phòng dùng chung
│  │  ├─ supabase/                  Browser client và server-only client
│  │  └─ xiangqi/
│  │     ├─ types.ts                Kiểu Board, Piece, Move, GameState
│  │     ├─ board.ts                Thế khai cuộc, helper cung và sông
│  │     ├─ engine.ts               Luật và trạng thái ván
│  │     ├─ notation-core.ts         Ký pháp không tạo vòng import
│  │     ├─ notation.ts              Public API ký pháp Việt
│  │     └─ ai.ts                    5 profile AI và search
│  └─ workers/
│     └─ xiangqi-ai.worker.ts       Tách tính AI khỏi main thread
├─ supabase/migrations/             Schema, constraint, RLS và Realtime publication
├─ scripts/smoke-online-room.mjs    Smoke test live và tự dọn dữ liệu
├─ tests/                           68 test engine, UI flow, audio voice và room protocol
└─ docs/ARCHITECTURE.md
```

## 4. Luồng gameplay

```mermaid
flowchart LR
  Input["Người chơi chọn ô"] --> Legal["generateLegalMoves"]
  Legal --> Apply["applyMove bất biến"]
  Apply --> Status["getGameStatus"]
  Status --> UI["Canvas + quân DOM + lịch sử"]
  Status -->|"đến lượt Đen"| Worker["AI Web Worker"]
  Worker --> Choice["chooseAIMove"]
  Choice --> Apply
  Apply --> Audio["Web Audio + voice"]
  Apply -->|"phòng local"| Channel["BroadcastChannel"]
```

`GameState` là nguồn trạng thái duy nhất ở client:

```ts
interface GameState {
  board: (Piece | null)[][];
  turn: "red" | "black";
  ply: number;
  history: readonly MoveRecord[];
}
```

Board luôn là `board[y][x]`, gồm 10 hàng và 9 cột. Đen ở hàng 0, Đỏ ở hàng 9.

## 5. Engine luật Cờ Tướng

### 5.1 Quy tắc từng quân

| Quân | Sinh nước hợp lệ |
| --- | --- |
| Xe | Đi ngang hoặc dọc đến trước quân cản đầu tiên; được ăn quân đối phương ở ô cản đầu tiên |
| Pháo | Khi không ăn, đi như Xe và không được vượt quân; khi ăn phải có đúng một quân làm màn |
| Mã | Đi hình chữ L; ô chân Mã theo hướng đi phải trống |
| Tượng | Đi chéo đúng hai ô, mắt Tượng phải trống, không được qua sông |
| Sĩ | Đi chéo một ô và luôn ở trong cung 3 x 3 của mình |
| Tướng | Đi ngang hoặc dọc một ô trong cung; có nước bắt Tướng bay khi hai Tướng cùng cột không bị chắn |
| Tốt | Đi thẳng một ô; sau khi qua sông được đi ngang một ô; không đi lùi |

### 5.2 Từ pseudo-legal đến legal

1. `generatePseudoLegalMovesForPiece` áp dụng hình học di chuyển từng quân.
2. Engine thử đặt quân lên board clone.
3. `isInCheck` dò mọi đòn tấn công vào Tướng bên vừa đi.
4. Nước làm lộ mặt hai Tướng hoặc khiến Tướng mình bị chiếu bị loại.
5. `generateLegalMoves` trả tập cuối cùng cho UI và AI.

### 5.3 Kết thúc ván

- Không còn Tướng: trạng thái `general-captured`, dùng cho animation và phòng lỗi mạng.
- Bị chiếu và không có nước hợp lệ: `checkmate`.
- Không bị chiếu nhưng không có nước hợp lệ: `stalemate`; theo Cờ Tướng, bên hết nước bị xử thua.
- Luật chiếu dai, bắt dai và lặp thế chưa được xử tự động. Production ranked cần lưu `positionKey` của mọi ply và áp một policy giải đấu cụ thể.

### 5.4 Ký pháp Việt

- Số cột nhìn từ phía người đi.
- `Bình` cho nước ngang.
- `Tấn` khi đi về phía đối phương.
- `Thoái` khi lùi về phía nhà.
- Mã, Tượng và Sĩ ghi số cột đích.
- Hai quân cùng loại trên một cột được phân biệt `trước`, `giữa`, `sau`.

## 6. AI 5 cấp

| Cấp | Profile | Search mặc định | Tính cách |
| --- | --- | --- | --- |
| 1 | Trương Phi Đãng Trí | Random có seed, đôi lúc chọn nửa dưới danh sách đánh giá | Cố tình bỏ sót nước ngon |
| 2 | Quan Vũ Kiêu Hùng | Greedy một lớp, chọn trong top 3 | Ham ăn quân, dễ mắc bẫy dài |
| 3 | Tào Tháo Đa Nghi | Tối đa depth 3, qsearch 1, 260 ms, 35.000 node | Ưu tiên an toàn Tướng và phòng thủ |
| 4 | Tư Mã Ý Thâm Trầm | Tối đa depth 4, qsearch 3, 550 ms, 100.000 node | Sắp nước chiến thuật và chuỗi ăn quân |
| 5 | Gia Cát Lượng Thần Cơ | Tối đa depth 6, qsearch 4, 950 ms, 240.000 node | Iterative deepening, cache thế cờ |

Search cấp 3-5 có:

- Negamax alpha-beta.
- Iterative deepening để luôn có nước tốt nhất từ vòng đã hoàn tất.
- Quiescence search cho chuỗi ăn quân và thế đang bị chiếu.
- Sắp nước theo TT move, MVV-LVA, killer move và history heuristic.
- Transposition table có giới hạn dung lượng.
- Time budget, node budget và `AbortSignal`.
- Nước fallback hợp lệ nếu hết thời gian ngay ở vòng đầu.

Không nên hứa cố định 7-10 ply trên mọi thế cờ. Branching factor khai cuộc rất lớn; depth thực tế phụ thuộc máy, time budget và độ nhiễu chiến thuật. Level 5 ưu tiên phản hồi dưới khoảng một giây và có thể đạt depth cao hơn ở tàn cuộc thưa quân.

## 7. Đồ họa và âm thanh

### Canvas và DOM

Canvas chỉ vẽ vật liệu bàn, đường kẻ, cung, sông và dấu vị trí. Mỗi quân là một `button` DOM tuyệt đối:

- Có accessible name tiếng Việt.
- Dùng stable piece id làm React key.
- Di chuyển bằng `transform: translate3d`, không cập nhật React theo từng frame.
- Ô đi hợp lệ và ô ăn quân là button thật.
- Board có thể lật 180 độ cho người cầm Đen mà engine không đổi tọa độ.

### Audio

- Tiếng đặt quân và va chạm được tổng hợp bằng Oscillator/Gain, không tải MP3.
- Voice dùng `SpeechSynthesisUtterance` với `lang = vi-VN`, chờ sự kiện `voiceschanged` và chỉ phát khi tìm được voice tiếng Việt; không rơi về giọng mặc định khác ngôn ngữ.
- Browser chỉ cho phát audio sau user gesture, nên âm đầu tiên được kích hoạt từ thao tác đi quân.
- Hai công tắc `Âm thanh` và `Cà khịa` độc lập.

## 8. Multiplayer local fallback

`useLocalRoom` dùng một channel theo room id:

```text
ky-vuong-room:<roomId>
```

Message hỗ trợ:

- `hello`
- `sync-request`
- `sync`
- `reset`
- `move` với `expectedPly`
- `chat`

Tab đầu ghi player id vào `localStorage` và nhận ghế Đỏ. Player id của mỗi tab nằm trong `sessionStorage`, nên tab thứ hai nhận ghế Đen. Sau handshake, chủ phòng gửi snapshot. Nước remote chỉ được áp nếu `expectedPly === local.ply`; sai phiên bản sẽ yêu cầu sync lại.

Adapter này chỉ được chọn khi thiếu env Supabase. Đây là công cụ test local, không phải bảo mật production: client vẫn là nguồn trạng thái và BroadcastChannel không đi qua Internet.

## 9. Multiplayer production đã triển khai

### 9.1 Lựa chọn

Vercel đã đưa WebSocket trên Functions và Fluid Compute vào Public Beta từ 22/06/2026. WebSocket vẫn gắn vào một Function instance, chịu vòng đời Function và cần reconnect cùng kho pub-sub bên ngoài. Vì API còn beta, MVP ít rủi ro hơn khi dùng Next.js trên Vercel kết hợp Supabase Auth, Postgres và Realtime.

Nguồn chính thức:

- [Vercel WebSocket Public Beta](https://vercel.com/changelog/websocket-support-is-now-in-public-beta)
- [Vercel WebSocket guide](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections)
- [Supabase Realtime database changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes)
- [Supabase Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization)
- [Supabase Anonymous Sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous)

### 9.2 Sơ đồ production

```mermaid
flowchart TB
  A["Browser A"] -->|"HTTPS intent"| API["Next.js Route Handlers"]
  B["Browser B"] -->|"HTTPS intent"| API
  API --> Auth["Xác minh Supabase JWT"]
  Auth --> Engine["Engine Cờ Tướng phía server"]
  Engine --> CAS["Compare-and-set theo version"]
  CAS --> DB[("games + members + messages")]
  DB --> State["Private Broadcast + RLS"]
  DB -.->|"rollout fallback"| Changes["Postgres Changes"]
  State --> A
  State --> B
  Changes --> A
  Changes --> B
  A <-->|"Chat chữ/sticker qua API + Realtime"| Lounge["room_messages"]
  B <-->|"Chat chữ/sticker qua API + Realtime"| Lounge
```

Client chỉ gửi ý định:

```json
{
  "expectedPly": 17,
  "move": {
    "from": { "x": 7, "y": 7 },
    "to": { "x": 7, "y": 4 }
  }
}
```

Server không tin board, màu quân, lượt, captured piece, notation, kết quả hoặc điểm do client gửi.

### 9.3 Tạo link phòng

1. Chủ phòng nhập tên; client anonymous sign-in theo từng tab để nhận UUID riêng.
2. `POST /api/rooms` gửi tên đã chuẩn hóa, sinh 24 byte random và mã hóa base64url.
3. Database chỉ lưu hash hoặc HMAC của invite token.
4. Link có dạng `/room/<opaque-token>`, không dùng `ABC123` làm capability chính.
5. Người thứ hai mở link, nhập tên rồi gọi `POST /api/rooms/join`.
6. API kiểm tra phòng chờ, hạn 24 giờ và ghế trống.
7. Partial unique index cho ghế Đỏ/Đen chống hai người chiếm cùng ghế; người tiếp theo là khán giả.

### 9.4 Mô hình dữ liệu

```text
xiangqi_games
  id uuid primary key
  status waiting | active | finished | expired
  state jsonb (board + turn + ply + history)
  version bigint
  red_user_id uuid
  black_user_id uuid
  winner red | black | null
  result_reason text nullable
  expires_at timestamptz

xiangqi_room_invites
  game_id uuid primary key
  invite_hash text unique (HMAC-SHA256)

xiangqi_game_members
  game_id uuid
  user_id uuid
  seat red | black | spectator
  display_name text (1..24 ký tự)
  primary key (game_id, user_id)

xiangqi_room_messages
  id uuid primary key
  game_id uuid
  sender_id uuid
  text varchar-like (1..160 characters after normalization)
  created_at timestamptz

xiangqi_campaign_progress
  device_hash text primary key (HMAC-SHA256)
  cleared_levels smallint[]
  updated_at timestamptz
```

### 9.5 Commit một nước đi

Route Handler thực hiện theo thứ tự:

1. Xác minh JWT và membership.
2. Kiểm tra ghế, trạng thái trận và lượt.
3. Đọc position và version chuẩn.
4. Dùng cùng engine để `applyMove` có validation đầy đủ.
5. Update row với điều kiện `version = phiên_bản_đã_đọc`; nếu không còn khớp thì trả `409`.
6. Tăng version, cập nhật snapshot cùng toàn bộ lịch sử nước đi.
7. Tính checkmate/winner phía server.
8. Trigger phát snapshot qua private Broadcast sau khi commit.

Ply/version sai trả `409 Conflict`; client cưỡng bức thay snapshot để hoàn tác optimistic UI. Cách này xử double-click, retry, hai tab cùng thao tác và giả mạo board.

### 9.6 Channel và RLS

- `xiangqi_games`: client subscribe UPDATE có filter theo game id.
- `xiangqi_room_messages`: client subscribe INSERT có filter theo game id.
- Tên nằm trên membership; response session chỉ trả tên Đỏ/Đen, không trả UUID anonymous.
- Client được grant `SELECT` nhưng không được `INSERT/UPDATE/DELETE`; mọi ghi đi qua server secret.

RLS gọi `is_xiangqi_game_member(game_id)` và chỉ cho `auth.uid()` là thành viên đọc row. Bảng invite không có policy client nên HMAC không bị đọc qua Data API. Không dùng Presence để xử thua vì tab nền và mạng di động có thể mất heartbeat.

### 9.7 Reconnect

Sau mỗi lần subscribe lại:

1. Khóa thao tác đi quân.
2. Tải snapshot authoritative.
3. Nhận snapshot chứa state và history đầy đủ.
4. Nếu optimistic move bị server từ chối, cưỡng bức thay state dù ply server thấp hơn.
5. Mở lại thao tác khi đối thủ đã nhận ghế Đen.

Realtime chỉ là cơ chế báo thay đổi. Postgres snapshot luôn là nguồn sự thật.

Mỗi mutation tăng `version`. Client áp trực tiếp snapshot trong Broadcast/Postgres payload, bỏ packet cũ hoặc trùng và chỉ gọi lại `/join` khi roster thay đổi/reconnect. Vì vậy một nước đi không còn phát sinh thêm waterfall API ở máy đối thủ. Chat dùng cùng private topic và dedupe theo message UUID.

## 10. API production hiện có

```text
POST /api/rooms
POST /api/rooms/join
POST /api/rooms/move
POST /api/rooms/reset
POST /api/rooms/chat
GET  /api/progress
POST /api/progress
```

Mọi response game dùng `Cache-Control: private, no-store`.

## 11. Biến môi trường và deploy

Client-safe:

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
NEXT_PUBLIC_APP_URL=
```

Server-only:

```env
SUPABASE_SECRET_KEY=
ROOM_INVITE_PEPPER=
```

Secret key bypass RLS nên không được có tiền tố `NEXT_PUBLIC_`.

Trình tự deploy:

1. Tạo Supabase project cùng region gần Vercel Function.
2. Bật anonymous auth và CAPTCHA nếu public.
3. Chạy `supabase/migrations/202607290001_online_rooms.sql` để tạo bảng, constraint, RLS và Realtime publication.
4. Chạy `supabase/migrations/202607290002_room_player_names.sql` để thêm tên người chơi và backfill phòng cũ.
5. Chạy `supabase/migrations/202607290003_room_realtime_broadcast.sql` để thêm private Broadcast cho nước đi/chat.
6. Chạy `supabase/migrations/202607290004_campaign_progress.sql` để lưu tập ải đã vượt theo device hash.
7. Xác nhận Anonymous Auth dùng role `authenticated` và RLS không có policy ghi từ client.
8. Khai báo env riêng cho Development, Preview và Production.
9. Chạy `pnpm test`, `pnpm build` và smoke test live.
10. Deploy Vercel và kiểm tra link bằng hai tab mới hoặc hai thiết bị khác nhau.

Tài liệu liên quan:

- [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Supabase Database Functions](https://supabase.com/docs/guides/database/functions)
- [Supabase Presence](https://supabase.com/docs/guides/realtime/presence)
- [Supabase Realtime limits](https://supabase.com/docs/guides/realtime/limits)
- [Vercel environment variables](https://vercel.com/docs/environment-variables)

## 12. Kiểm thử

Test engine bao phủ:

- Khai cuộc có đúng 32 quân và 44 nước hợp lệ.
- Xe dừng ở quân cản.
- Pháo ăn qua đúng một màn.
- Mã bị cản chân.
- Tượng bị cản mắt và không qua sông.
- Sĩ, Tướng không ra cung.
- Tướng bay.
- Tốt trước và sau khi qua sông.
- Self-check và lộ mặt Tướng.
- Checkmate, stalemate.
- Bất biến state và ký pháp Việt.

Test AI bao phủ evaluation, deterministic seed, greedy capture, tính hợp lệ mọi level, forced general capture, timeout fallback và bounded transposition table.

Visual QA cần kiểm tra thêm:

- Canvas rõ ở DPR 1 và 2.
- Board không bị cắt ở laptop thấp.
- Mobile xếp board trước danh sách ải.
- Focus visible cho quân, target và controls.
- Reduced motion tắt shake, pulse và animation dài.
- Hai tab phòng local đồng bộ move và chat.
