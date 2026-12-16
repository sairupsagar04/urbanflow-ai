import { useEffect, useRef, useState } from 'react';

/**
 * Live telemetry client. Reconnects with exponential backoff + jitter
 * (1s -> 30s cap). Incoming ticks are applied to React state at most
 * twice per second regardless of server tick rate, so a fast feed
 * cannot thrash rendering. Data is SIMULATED sensor telemetry and is
 * labelled as such everywhere it renders.
 */
export interface ApproachTelemetry {
  intersectionId: string;
  intersectionName: string;
  approach: string;
  roadName: string;
  lanes: number;
  vehiclesPerMinute: number;
  capacityPerMinute: number;
  vcRatio: number;
  congestionLevel: string;
  queueVehicles: number;
}

export interface TelemetryTick {
  type: 'telemetry';
  simulated: true;
  tick: number;
  simTime: string;
  approaches: ApproachTelemetry[];
  summary: { maxVcRatio: number; severeCount: number; avgVcRatio: number };
}

export type FeedConnection = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export function useLiveFeed(accessToken: string | null, enabled: boolean) {
  const [tick, setTick] = useState<TelemetryTick | null>(null);
  const [connection, setConnection] = useState<FeedConnection>('closed');
  const [running, setRunning] = useState(false);
  const [incidentEvent, setIncidentEvent] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const lastAppliedRef = useRef(0);
  const pendingRef = useRef<TelemetryTick | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let closed = false;
    let attempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout>;
    let applyTimer: ReturnType<typeof setInterval>;

    const connect = () => {
      setConnection(attempt === 0 ? 'connecting' : 'reconnecting');
      const wsBase = window.location.hostname.endsWith('.vercel.app') ? 'wss://urbanflow-ai-api.onrender.com' : (window.location.protocol === 'https:' ? 'wss' : 'ws') + '://' + window.location.host;
      const ws = new WebSocket(wsBase + '/api/v1/feed');
      wsRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        setConnection('connected');
        ws.send(JSON.stringify({ type: 'auth', token: accessToken ?? '' }));
      };
      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'telemetry') {
          pendingRef.current = msg;
          const now = Date.now();
          if (now - lastAppliedRef.current >= 500) {
            lastAppliedRef.current = now;
            setTick(msg);
            pendingRef.current = null;
          }
        } else if (msg.type === 'feed_status') {
          setRunning(Boolean(msg.status?.running));
        } else if (msg.type === 'hello') {
          setRunning(Boolean(msg.status?.running));
        } else if (msg.type === 'incident_created') {
          setIncidentEvent(
            `${msg.created} incident(s) auto-created from live feed at tick ${msg.tick}`,
          );
        }
      };
      ws.onclose = () => {
        if (closed) return;
        attempt++;
        const delay = Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500;
        setConnection('reconnecting');
        reconnectTimer = setTimeout(connect, delay);
      };
      ws.onerror = () => ws.close();
    };

    // Flush a throttled pending tick so the final state always lands.
    applyTimer = setInterval(() => {
      if (pendingRef.current && Date.now() - lastAppliedRef.current >= 500) {
        lastAppliedRef.current = Date.now();
        setTick(pendingRef.current);
        pendingRef.current = null;
      }
    }, 250);

    connect();
    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      clearInterval(applyTimer);
      wsRef.current?.close();
      setConnection('closed');
    };
  }, [enabled, accessToken]);

  const control = (action: 'start' | 'stop' | 'surge', extra: Record<string, unknown> = {}) => {
    wsRef.current?.send(JSON.stringify({ type: 'control', action, ...extra }));
    if (action === 'start') setRunning(true);
    if (action === 'stop') setRunning(false);
  };

  return { tick, connection, running, incidentEvent, control };
}
