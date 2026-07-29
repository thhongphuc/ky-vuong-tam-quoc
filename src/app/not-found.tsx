import Link from "next/link";

export default function NotFound() {
  return (
    <main className="error-page">
      <div className="seal-mark">將</div>
      <h1>Ải này không tồn tại</h1>
      <p>Đường dẫn phòng đã sai hoặc trận đấu đã kết thúc.</p>
      <Link className="primary-button" href="/">
        Trở về đại bản doanh
      </Link>
    </main>
  );
}
