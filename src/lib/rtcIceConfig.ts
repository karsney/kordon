import { APP_CONFIG } from "../config/appConfig";
import type { IceServerConfig } from "../types/protocol";

export class RtcIceConfig {
  servers: IceServerConfig[] = [...APP_CONFIG.ice.fallbackStunServers];
  pending: Promise<boolean> | null = null;

  set(servers: IceServerConfig[] | Promise<IceServerConfig[]>): void {
    if (Array.isArray(servers)) {
      this.servers = servers;
      this.pending = null;
      return;
    }
    const pending = servers.catch(() => [...APP_CONFIG.ice.fallbackStunServers]).then((resolved) => {
      if (this.pending !== pending) return false;
      this.servers = resolved;
      this.pending = null;
      return true;
    });
    this.pending = pending;
  }
}
