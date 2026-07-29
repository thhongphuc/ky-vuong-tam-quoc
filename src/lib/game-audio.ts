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

function normalizedVoiceLanguage(language: string): string {
  return language.trim().toLowerCase().replaceAll("_", "-");
}

/**
 * Pick a real Vietnamese voice instead of relying on the browser's fallback.
 * Chrome/Edge often return an empty voice list until `voiceschanged` fires,
 * so this helper is intentionally exported and kept pure for deterministic
 * tests.
 */
export function pickVietnameseVoice(
  voices: readonly Pick<SpeechSynthesisVoice, "lang" | "name">[],
): Pick<SpeechSynthesisVoice, "lang" | "name"> | null {
  const vietnamese = voices.filter((voice) => {
    const language = normalizedVoiceLanguage(voice.lang);
    return language === "vi" || language.startsWith("vi-") || /vietnamese|tiếng việt/i.test(voice.name);
  });
  return vietnamese.find((voice) => normalizedVoiceLanguage(voice.lang) === "vi-vn") ?? vietnamese[0] ?? null;
}

let voiceLoadPromise: Promise<SpeechSynthesisVoice | null> | null = null;

function loadVietnameseVoice(): Promise<SpeechSynthesisVoice | null> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.resolve(null);
  }

  const synthesis = window.speechSynthesis;
  const immediate = pickVietnameseVoice(synthesis.getVoices());
  if (immediate) return Promise.resolve(immediate as SpeechSynthesisVoice);
  if (voiceLoadPromise) return voiceLoadPromise;

  voiceLoadPromise = new Promise<SpeechSynthesisVoice | null>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      synthesis.removeEventListener("voiceschanged", finish);
      const voice = pickVietnameseVoice(synthesis.getVoices());
      resolve(voice as SpeechSynthesisVoice | null);
    };
    synthesis.addEventListener("voiceschanged", finish, { once: true });
    // Some browsers never emit `voiceschanged` when no local voice exists.
    // Stop waiting after a short grace period rather than using the wrong
    // system voice.
    window.setTimeout(finish, 1_200);
  }).finally(() => {
    voiceLoadPromise = null;
  });
  return voiceLoadPromise;
}

export function speakVietnamese(text: string, enabled: boolean): void {
  if (
    !enabled ||
    typeof window === "undefined" ||
    !("speechSynthesis" in window) ||
    typeof SpeechSynthesisUtterance === "undefined"
  ) {
    return;
  }
  const synthesis = window.speechSynthesis;
  void loadVietnameseVoice().then((voice) => {
    if (!voice || !enabled) return;
    synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "vi-VN";
    utterance.voice = voice;
    utterance.rate = 1.06;
    utterance.pitch = 0.92;
    synthesis.speak(utterance);
  });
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
