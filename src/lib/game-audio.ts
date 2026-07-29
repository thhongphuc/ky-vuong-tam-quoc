import type { PieceType } from "./xiangqi";

let context: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioContextCtor = window.AudioContext;
  if (!AudioContextCtor) return null;
  context ??= new AudioContextCtor();
  if (context.state === "suspended") void context.resume();
  return context;
}

function tone(
  frequency: number,
  duration: number,
  type: OscillatorType,
  volume: number,
  delay = 0,
): void {
  const audio = getContext();
  if (!audio) return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const start = audio.currentTime + delay;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, frequency * 0.7), start + duration);
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

function woodClick(): void {
  tone(420, 0.055, "triangle", 0.1);
  tone(118, 0.08, "sine", 0.16, 0.018);
}

function impact(): void {
  tone(190, 0.16, "sawtooth", 0.08);
  tone(82, 0.24, "square", 0.06, 0.025);
}

const CAPTURE_LINES: Readonly<Partial<Record<PieceType, readonly string[]>>> = {
  chariot: ["Úi giời ơi! Ăn con Xe nè! Mất Xe rồi con ơi!"],
  cannon: ["Pháo nổ đùng đùng!"],
  horse: ["Tách tách... Ngựa biến mất!"],
  elephant: ["Tượng đổ rồi nhé!"],
  advisor: ["Mất Sĩ, cửa cung rộng mở!"],
  soldier: ["Một chú Tốt đã rời cuộc chơi!"],
  general: ["Game là dễ! Thua rồi nhé!", "Alo 115, có ca cấp cứu!"],
};

export function speakVietnamese(text: string, enabled: boolean): void {
  if (!enabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "vi-VN";
  utterance.rate = 1.06;
  utterance.pitch = 0.92;
  const voice = window.speechSynthesis
    .getVoices()
    .find((candidate) => candidate.lang.toLowerCase().startsWith("vi"));
  if (voice) utterance.voice = voice;
  window.speechSynthesis.speak(utterance);
}

export function playMoveSound(enabled: boolean): void {
  if (enabled) woodClick();
}

export function playCaptureSound(
  captured: PieceType,
  soundEnabled: boolean,
  voiceEnabled: boolean,
): void {
  if (soundEnabled) impact();
  const lines = CAPTURE_LINES[captured] ?? ["Ăn quân gọn ghẽ!"];
  speakVietnamese(lines[Math.floor(Math.random() * lines.length)], voiceEnabled);
}

export function playCheckSound(soundEnabled: boolean, voiceEnabled: boolean): void {
  if (soundEnabled) {
    tone(330, 0.14, "square", 0.06);
    tone(494, 0.18, "square", 0.05, 0.12);
  }
  speakVietnamese("Chiếu Tướng! Liệu mà đỡ đi nhé!", voiceEnabled);
}

export function playVictorySound(soundEnabled: boolean, voiceEnabled: boolean): void {
  if (soundEnabled) {
    [262, 330, 392, 523].forEach((frequency, index) =>
      tone(frequency, 0.2, "triangle", 0.07, index * 0.11),
    );
  }
  speakVietnamese("Game là dễ! Qua ải rồi nhé!", voiceEnabled);
}
