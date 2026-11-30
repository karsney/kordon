import { useCallback, useRef, useState } from "react";
import { APP_CONFIG } from "../config/appConfig";

/**
 * Tracks consecutive failed connect/reconnect attempts for the active server
 * and flips `serverUnreachable` after reaching the configured failure limit.
 */
export function useServerReachability() {
  const failedAttemptsRef = useRef(0);
  const [serverUnreachable, setServerUnreachable] = useState(false);

  const recordFailure = useCallback(() => {
    failedAttemptsRef.current += 1;
    if (failedAttemptsRef.current >= APP_CONFIG.server.unreachableAttemptLimit) {
      setServerUnreachable(true);
    }
  }, []);

  const resetReachability = useCallback(() => {
    failedAttemptsRef.current = 0;
    setServerUnreachable(false);
  }, []);

  return { serverUnreachable, recordFailure, resetReachability };
}
