# Kỳ Vương Tam Quốc: Bị Máy Hành

Web game Cờ Tướng chạy trực tiếp trong trình duyệt, gồm chế độ vượt ải với 5 cấp AI và phòng đấu online qua link bằng Supabase Realtime. Dự án dùng Next.js App Router, React, TypeScript, Tailwind CSS 4, Canvas 2D và Web Audio API.

## Chạy local

Yêu cầu Node.js 20.9 trở lên. Node.js 22 hoặc 24 được khuyến nghị.

```bash
npm install
npm run local
```

Mở [http://localhost:3000](http://localhost:3000).

`npm run local` sẽ build rồi chạy bản production local ổn định. Khi đang sửa code và cần hot reload, dùng `npm run dev`.

Nếu dùng pnpm:

```bash
pnpm install
pnpm local
```

Không cần biến môi trường để chơi với AI hoặc thử fallback phòng local. Khi có đủ biến Supabase, nút `Đấu bạn` tự động dùng phòng online.

## Cấu hình phòng online Supabase

1. Tạo Supabase project và bật **Authentication → Providers → Anonymous Sign-Ins**.
2. Mở **SQL Editor**, chạy bốn migration theo thứ tự:
   - [schema phòng online](supabase/migrations/202607290001_online_rooms.sql)
   - [tên chủ phòng và khách](supabase/migrations/202607290002_room_player_names.sql)
   - [Broadcast độ trễ thấp cho nước đi và chat](supabase/migrations/202607290003_room_realtime_broadcast.sql)
   - [tiến độ vượt ải theo thiết bị ẩn danh](supabase/migrations/202607290004_campaign_progress.sql)
3. Sao chép `.env.example` thành `.env.local`, rồi điền:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_APP_URL=http://localhost:3000
SUPABASE_SECRET_KEY=sb_secret_...
ROOM_INVITE_PEPPER=<ít nhất 32 byte ngẫu nhiên>
```

4. Chạy `pnpm dev`, bấm `Đấu bạn`, sao chép link và mở trên trình duyệt/thiết bị khác.

Không gửi `SUPABASE_SECRET_KEY` hoặc `ROOM_INVITE_PEPPER` cho client và không commit `.env.local`. Publishable key được phép xuất hiện trong browser, nhưng migration vẫn bắt buộc vì nó bật RLS: client chỉ đọc được game mà `auth.uid()` là thành viên; mọi ghi dữ liệu đều qua API server.

Nếu không có env Supabase, app vẫn dùng `BroadcastChannel` để thử hai tab cùng origin.

## Deploy Vercel

1. Push source lên GitHub; chỉ `.env.example` được commit.
2. Import repository vào Vercel.
3. Trong **Project → Settings → Environment Variables**, thêm đủ năm biến trên cho Production và Preview.
4. Đặt `NEXT_PUBLIC_APP_URL` thành domain Vercel/custom domain.
5. Deploy lại sau mỗi lần thay env.

Secret key từng bị lộ phải được rotate trong **Supabase → Settings → API Keys** trước khi mở site công khai.

## Các lệnh kiểm tra

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

Hiện có 80 test cho engine, AI, gameplay, ánh xạ bàn cờ, cà khịa, chọn voice Việt, tiến độ và protocol phòng local/online.

## Đã triển khai

- Bàn Cờ Tướng chuẩn 9 x 10, Đỏ đi trước.
- Luật Xe, Pháo, Mã, Tượng, Sĩ, Tướng và Tốt.
- Cản chân Mã, mắt Tượng, pháo qua màn, giới hạn cung và sông.
- Kiểm tra tự chiếu, hai Tướng đối mặt, chiếu, chiếu bí và hòa bí tính là thua.
- Ký pháp Việt như `Pháo 2 Tấn 5`, `Xe 9 Bình 8`.
- 5 cấp AI, từ random có chủ ý đến alpha-beta sâu dần.
- AI cấp cao chạy trong Web Worker để không khóa giao diện.
- Mở khóa ải và cộng điểm một lần cho mỗi tướng bị hạ; lưu local tức thời rồi hợp nhất lên Supabase bằng cookie thiết bị ẩn danh.
- Canvas vẽ bàn cờ, quân cờ DOM hỗ trợ focus và animation.
- Avatar Tam Quốc riêng cho người chơi và máy.
- Âm thanh tổng hợp bằng Web Audio API, voice cà khịa bằng Speech Synthesis.
- Máy tự thả icon và câu cà khịa theo loại quân vừa ăn, đồng thời lưu vào chat.
- Hiệu ứng chọn quân, gợi ý nước đi, ăn quân, rung bàn và banner chiếu Tướng.
- Lịch sử nước đi, chat chữ/sticker và phòng online qua link; nước đi/chat dùng private Realtime Broadcast với Postgres Changes làm fallback rollout.
- Supabase Anonymous Auth, RLS, server-authoritative move validation và Realtime reconnect.
- Link mời 192-bit chỉ lưu HMAC trong database; ghế Đỏ/Đen được khóa bằng unique index.
- Chủ phòng và khách đều nhập tên; tên được lưu theo từng membership trong phòng.
- Supabase Auth dùng session riêng cho từng tab, nên mở link mời ở tab mới sẽ nhận đúng ghế Đen.
- Fallback local tự chia tab đầu là Đỏ, tab thứ hai là Đen và tab tiếp theo là khán giả.
- Responsive cho desktop, tablet và mobile, có `prefers-reduced-motion`.

Trình duyệt không cho website đọc MAC address. Dự án cũng không dùng IP vì IP động và nhiều người có thể chung một mạng. Tiến độ server được gắn với cookie ngẫu nhiên `HttpOnly`, sau đó HMAC trước khi lưu database; xóa dữ liệu trình duyệt sẽ tạo một định danh mới.

## Giới hạn hiện tại

- Chưa xử luật chiếu dai, bắt quân dai và lặp thế theo quy chế giải đấu. Các luật này cần chính sách trọng tài riêng và lịch sử position hash.
- BXH hiện lưu local, chưa phải BXH toàn cầu.
- Phòng online hết hạn sau 24 giờ; project public nên bật CAPTCHA để hạn chế lạm dụng Anonymous Auth.
- Voice ưu tiên đúng giọng `vi-VN` và chờ trình duyệt nạp danh sách voice. Nếu máy chưa cài voice tiếng Việt, app sẽ bỏ qua phần đọc thay vì dùng giọng Anh/Trung sai ngôn ngữ; hãy cài thêm Vietnamese text-to-speech trong hệ điều hành hoặc dùng trình duyệt có voice `vi-VN`.

## Tài liệu kỹ thuật

Xem [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) để đọc cấu trúc thư mục, luật engine, AI, kiến trúc realtime, mô hình dữ liệu, chống gian lận và quy trình deploy Vercel.

cường
