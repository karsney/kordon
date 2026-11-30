import { useCallback, useRef, useState, type SetStateAction } from "react";
import type { RoomSnapshot } from "../types/protocol";

export function useRoomSnapshot() {
  const roomRef = useRef<RoomSnapshot | null>(null);
  const [room, renderRoom] = useState(roomRef.current);
  const setRoom = useCallback((update: SetStateAction<RoomSnapshot | null>) => {
    // Consume signaling events in order, including events delivered before React renders.
    const next = typeof update === "function" ? update(roomRef.current) : update;
    roomRef.current = next;
    renderRoom(next);
  }, []);

  return { room, roomRef, setRoom };
}
