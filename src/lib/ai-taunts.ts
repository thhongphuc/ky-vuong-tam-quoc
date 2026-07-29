import type { PieceType } from "./xiangqi";

export interface AICaptureTaunt {
  readonly icon: string;
  readonly text: string;
}

const CAPTURE_TAUNTS: Readonly<Record<PieceType, readonly AICaptureTaunt[]>> = {
  soldier: [
    { icon: "😂", text: "Một chú Tốt vừa bay màu!" },
    { icon: "🍜", text: "Tốt này máy xin làm món khai vị nhé!" },
  ],
  horse: [
    { icon: "🐴", text: "Ngựa chạy đâu cho thoát!" },
    { icon: "😏", text: "Mất Mã rồi, còn bài gì nữa không?" },
  ],
  cannon: [
    { icon: "💥", text: "Pháo tịt ngòi rồi nha!" },
    { icon: "😂", text: "Đùng một cái… bay luôn con Pháo!" },
  ],
  chariot: [
    { icon: "😱", text: "Úi giời, Xe xịn mà để máy ăn à?" },
    { icon: "🏎️", text: "Xe đã vào bãi giữ của máy!" },
  ],
  elephant: [
    { icon: "🐘", text: "Tượng đổ, bờ sông trống rồi nhé!" },
    { icon: "😂", text: "Con Tượng này hơi… nhẹ cân!" },
  ],
  advisor: [
    { icon: "🛡️", text: "Mất Sĩ, cửa cung mở toang!" },
    { icon: "😏", text: "Cận vệ nghỉ phép rồi nha!" },
  ],
  general: [
    { icon: "👑", text: "Game là dễ! Tướng đi nghỉ nhé!" },
    { icon: "🚑", text: "Alo 115, cuối map có ca cấp cứu!" },
  ],
};

export function getAICaptureTaunt(type: PieceType, ply: number): AICaptureTaunt {
  const choices = CAPTURE_TAUNTS[type];
  return choices[Math.abs(ply) % choices.length];
}
