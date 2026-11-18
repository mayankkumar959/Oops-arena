import type { ConnectionInfo } from "@/lib/client/live-room";

export function NetworkStatus({ connection, onResume }: { connection: ConnectionInfo; onResume: () => void }) {
  const { mode, ping } = connection;
  const quality = mode === "paused" ? "paused" : ping === null ? "unknown" : ping < 120 ? "good" : ping < 300 ? "fair" : "poor";
  return <button type="button" className={`network-status network-status--${quality}`} onClick={onResume}
    title={mode === "paused" ? "Connection paused to save resources. Tap to reconnect." : `${mode === "live" ? "Live updates" : mode === "fallback" ? "Fallback sync while live updates reconnect" : "Connecting to live updates"}. Ping measures a network round trip, not move confirmation time.`}
    aria-label={mode === "paused" ? "Reconnect game" : `Connection ${mode}${ping === null ? "" : `, ping ${ping} milliseconds`}`}>
    <span className="network-status__bars" aria-hidden><i /><i /><i /></span>
    <span>{mode === "paused" ? "Tap to reconnect" : ping === null ? "Online" : `${ping} ms`}</span>
    {mode === "fallback" && <small>Sync</small>}
  </button>;
}
