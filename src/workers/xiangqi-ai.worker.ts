/// <reference lib="webworker" />

import { chooseAIMove, type AILevel, type GameState } from "@/lib/xiangqi";

interface AIWorkerRequest {
  readonly id: number;
  readonly state: GameState;
  readonly level: AILevel;
}

self.onmessage = (event: MessageEvent<AIWorkerRequest>) => {
  const { id, state, level } = event.data;
  const result = chooseAIMove(state, level, { seed: `${state.ply}-${level}` });
  self.postMessage({ id, result });
};

export {};
