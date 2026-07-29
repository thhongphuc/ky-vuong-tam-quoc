import { GameApp } from "@/components/game/GameApp";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  return <GameApp mode="room" roomId={roomId} />;
}
