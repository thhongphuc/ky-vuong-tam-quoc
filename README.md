# Kỳ Vương Tam Quốc: Bị Máy Hành

Web game Cờ Tướng chạy trực tiếp trong trình duyệt, gồm chế độ vượt ải với 5 cấp AI và phòng đấu local qua link. Dự án dùng Next.js App Router, React, TypeScript, Tailwind CSS 4, Canvas 2D và Web Audio API.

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

Không cần biến môi trường để chơi với AI hoặc thử phòng local.

## Thử phòng hai người trên cùng máy

1. Bấm `Đấu bạn`.
2. Sao chép link phòng.
3. Mở link trong tab thứ hai của cùng trình duyệt.
4. Tab đầu cầm Đỏ, tab sau cầm Đen. Nước đi và sticker đồng bộ qua `BroadcastChannel`.

Chế độ này là adapter local để kiểm tra gameplay trước. Muốn hai thiết bị khác nhau chơi qua Internet, dùng kiến trúc Supabase Realtime mô tả trong [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Các lệnh kiểm tra

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

Hiện có 50 test cho engine, AI, gameplay, ánh xạ bàn cờ, cà khịa và protocol phòng local.

## Đã triển khai

- Bàn Cờ Tướng chuẩn 9 x 10, Đỏ đi trước.
- Luật Xe, Pháo, Mã, Tượng, Sĩ, Tướng và Tốt.
- Cản chân Mã, mắt Tượng, pháo qua màn, giới hạn cung và sông.
- Kiểm tra tự chiếu, hai Tướng đối mặt, chiếu, chiếu bí và hòa bí tính là thua.
- Ký pháp Việt như `Pháo 2 Tấn 5`, `Xe 9 Bình 8`.
- 5 cấp AI, từ random có chủ ý đến alpha-beta sâu dần.
- AI cấp cao chạy trong Web Worker để không khóa giao diện.
- Mở khóa ải và cộng điểm một lần cho mỗi tướng bị hạ, lưu bằng `localStorage`.
- Canvas vẽ bàn cờ, quân cờ DOM hỗ trợ focus và animation.
- Avatar Tam Quốc riêng cho người chơi và máy.
- Âm thanh tổng hợp bằng Web Audio API, voice cà khịa bằng Speech Synthesis.
- Máy tự thả icon và câu cà khịa theo loại quân vừa ăn, đồng thời lưu vào chat.
- Hiệu ứng chọn quân, gợi ý nước đi, ăn quân, rung bàn và banner chiếu Tướng.
- Lịch sử nước đi, chat sticker và phòng local qua link.
- Phòng local tự chia tab đầu là Đỏ, tab thứ hai là Đen và tab tiếp theo là khán giả.
- Responsive cho desktop, tablet và mobile, có `prefers-reduced-motion`.

## Giới hạn hiện tại

- Chưa xử luật chiếu dai, bắt quân dai và lặp thế theo quy chế giải đấu. Các luật này cần chính sách trọng tài riêng và lịch sử position hash.
- BXH hiện lưu local, chưa phải BXH toàn cầu.
- Link phòng chỉ đồng bộ giữa các tab trên cùng máy khi chưa cấu hình backend realtime.
- Voice phụ thuộc giọng `vi-VN` có sẵn trên hệ điều hành. Nếu không có, trình duyệt dùng giọng mặc định.

## Tài liệu kỹ thuật

Xem [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) để đọc cấu trúc thư mục, luật engine, AI, kiến trúc realtime, mô hình dữ liệu, chống gian lận và quy trình deploy Vercel.

cường 