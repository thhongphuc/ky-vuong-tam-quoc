import type { GameState, Move } from "@/lib/xiangqi";

export type RoomSeat = "red" | "black" | "spectator";
export type RoomConnectionStatus = "waiting" | "connected" | "unsupported" | "error";

/** Public names shown in a room. User ids are intentionally not exposed. */
export interface RoomPlayers {
  readonly red: string;
  readonly black: string | null;
}

export type RoomPayload =
  | { type: "hello" }
  | { type: "move"; move: Move; expectedPly: number }
  | { type: "chat"; text: string }
  | { type: "sync-request" }
  | { type: "sync"; state: GameState }
  | { type: "reset"; state: GameState };

export interface RoomEnvelope {
  readonly id: string;
  readonly payload: RoomPayload;
}

export interface OnlineRoomSession {
  readonly gameId: string;
  readonly seat: RoomSeat;
  readonly state: GameState;
  readonly version: number;
  readonly hasOpponent: boolean;
  readonly players: RoomPlayers;
  readonly lastAction: "create" | "join" | "move" | "reset";
}

export interface OnlineRoomGameRow {
  readonly id: string;
  readonly state: GameState;
  readonly version: number;
  readonly status: "waiting" | "active" | "finished" | "expired";
  readonly black_user_id: string | null;
  readonly last_action: "create" | "join" | "move" | "reset";
}

export interface OnlineRoomMessageRow {
  readonly id: string;
  readonly game_id: string;
  readonly sender_id: string;
  readonly text: string;
  readonly created_at: string;
}
