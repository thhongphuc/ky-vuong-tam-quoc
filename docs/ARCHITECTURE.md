# Kiến trúc Kỳ Vương Tam Quốc

Tài liệu này mô tả bản local hiện tại và đường nâng cấp thành multiplayer Internet trên Vercel. Các nhận định dịch vụ được kiểm tra ngày 29/07/2026.

## 1. Mục tiêu kỹ thuật

- Chạy ngay trong trình duyệt, không Electron và không lớp giả lập desktop OS.
- Gameplay local không phụ thuộc database, tài khoản hay API key.
- Engine thuần TypeScript, dùng chung được cho UI, AI, test và backend xác thực.
- Giao diện không khóa main thread khi AI cấp cao tính nước.
- Realtime được tách thành adapter. Bản local dùng `BroadcastChannel`; production dùng Supabase Realtime.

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
| Production room | Supabase Auth, Postgres, Realtime | Identity, nguồn trạng thái chuẩn, Broadcast, Presence |
| Host | Vercel | Next.js web và Route Handlers |

## 3. Cấu trúc thư mục

```text
.
├─ src/
│  ├─ app/
│  │  ├─ layout.tsx                 Metadata và root layout
│  │  ├─ page.tsx                   Chế độ vượt ải
│  │  ├─ room/[roomId]/page.tsx     Phòng qua link
│  │  └─ globals.css                Toàn bộ visual system và responsive
│  ├─ components/game/
│  │  ├─ GameApp.tsx                Orchestrator gameplay, AI, phòng, chat
│  │  └─ XiangqiBoard.tsx           Canvas board và quân cờ DOM
│  ├─ hooks/
│  │  └─ useLocalRoom.ts            Adapter realtime local
│  ├─ lib/
│  │  ├─ game-audio.ts              SFX và voice-over
│  │  ├─ progression.ts             Mở khóa ải, điểm local
│  │  └─ xiangqi/
│  │     ├─ types.ts                Kiểu Board, Piece, Move, GameState
│  │     ├─ board.ts                Thế khai cuộc, helper cung và sông
│  │     ├─ engine.ts               Luật và trạng thái ván
│  │     ├─ notation-core.ts         Ký pháp không tạo vòng import
│  │     ├─ notation.ts              Public API ký pháp Việt
│  │     └─ ai.ts                    5 profile AI và search
│  └─ workers/
│     └─ xiangqi-ai.worker.ts       Tách tính AI khỏi main thread
├─ tests/
│  ├─ xiangqi-engine.test.ts        18 test luật
│  └─ ai.test.ts                    7 test AI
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
- Voice dùng `SpeechSynthesisUtterance` với `lang = vi-VN`.
- Browser chỉ cho phát audio sau user gesture, nên âm đầu tiên được kích hoạt từ thao tác đi quân.
- Hai công tắc `Âm thanh` và `Cà khịa` độc lập.

## 8. Multiplayer local hiện tại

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

Đây là công cụ test local, không phải bảo mật production. Client vẫn là nguồn trạng thái và BroadcastChannel không đi qua Internet.

## 9. Kiến trúc multiplayer production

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
  Engine --> RPC["Postgres RPC transaction"]
  RPC --> DB[("games + moves + members")]
  DB --> Trigger["DB trigger"]
  Trigger --> State["Private Realtime Broadcast"]
  State --> A
  State --> B
  A <-->|"Sticker + Presence"| Lounge["Private lounge channel"]
  B <-->|"Sticker + Presence"| Lounge
```

Client chỉ gửi ý định:

```json
{
  "clientMoveId": "uuid",
  "expectedVersion": 17,
  "from": { "x": 7, "y": 7 },
  "to": { "x": 7, "y": 4 }
}
```

Server không tin board, màu quân, lượt, captured piece, notation, kết quả hoặc điểm do client gửi.

### 9.3 Tạo link phòng

1. Client anonymous sign-in để nhận UUID.
2. `POST /api/rooms` sinh 24 byte random và mã hóa base64url.
3. Database chỉ lưu hash hoặc HMAC của invite token.
4. Link có dạng `/room/<opaque-token>`, không dùng `ABC123` làm capability chính.
5. Người thứ hai gọi `POST /api/rooms/join`.
6. Transaction `FOR UPDATE` kiểm tra phòng chờ, hạn dùng và ghế trống.
7. Unique constraint `(game_id, seat)` chống hai người chiếm cùng ghế.

### 9.4 Mô hình dữ liệu

```text
games
  id uuid primary key
  invite_hash bytea unique
  status waiting | active | finished | expired
  position jsonb
  side_to_move red | black
  version bigint
  ply integer
  red_user_id uuid
  black_user_id uuid
  winner_user_id uuid nullable
  result_reason text nullable
  expires_at timestamptz

game_members
  game_id uuid
  user_id uuid
  seat red | black
  primary key (game_id, user_id)
  unique (game_id, seat)

moves
  game_id uuid
  ply integer
  actor_id uuid
  client_move_id uuid
  from_square text
  to_square text
  notation text
  captured_piece text nullable
  position_hash text
  unique (game_id, ply)
  unique (game_id, actor_id, client_move_id)
```

### 9.5 Commit một nước đi

Route Handler thực hiện theo thứ tự:

1. Xác minh JWT và membership.
2. Kiểm tra ghế, trạng thái trận và lượt.
3. Đọc position và version chuẩn.
4. Dùng cùng engine để gọi `isLegalMove`.
5. RPC khóa row, kiểm tra lại `expectedVersion` và idempotency key.
6. Tăng version, ghi move immutable, cập nhật position.
7. Tính checkmate, winner và điểm đúng một lần.
8. DB trigger phát state sau khi transaction commit.

Version sai trả `409 Conflict`; client tải snapshot mới. Cách này xử double-click, retry, hai tab cùng thao tác và giả mạo board.

### 9.6 Channel và RLS

- `game:<id>:state`: thành viên chỉ được đọc Broadcast; chỉ DB trigger được phát state chuẩn.
- `game:<id>:lounge`: thành viên được đọc và gửi sticker/chat có giới hạn.
- `game:<id>:presence`: chỉ giữ user id, ghế và online state.

Tất cả channel đặt `private: true`. Policy trên `realtime.messages` kiểm tra `auth.uid()` thuộc `game_members` và `realtime.topic()` đúng game. Không dùng Presence để xử thua vì tab nền và mạng di động có thể mất heartbeat.

### 9.7 Reconnect

Sau mỗi lần subscribe lại:

1. Khóa thao tác đi quân.
2. Tải snapshot authoritative.
3. Chỉ áp event có `version > localVersion`.
4. Tải các move sau `lastPly` nếu UI cần phục hồi lịch sử.
5. Mở lại thao tác khi snapshot và subscription cùng sẵn sàng.

Broadcast replay chỉ là tối ưu. Postgres snapshot luôn là nguồn sự thật.

## 10. API production đề xuất

```text
POST /api/rooms
POST /api/rooms/join
GET  /api/games/:id
POST /api/games/:id/moves
POST /api/games/:id/resign
POST /api/games/:id/draw-offer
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
3. Chạy migration bảng, constraint, RPC, trigger và RLS.
4. Tắt public Realtime channels.
5. Khai báo env riêng cho Development, Preview và Production.
6. Chạy `pnpm test && pnpm build`.
7. Deploy Vercel và kiểm tra reconnect bằng hai mạng khác nhau.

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
