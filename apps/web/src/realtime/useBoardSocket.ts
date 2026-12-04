import { useCallback, useRef, useState, useEffect } from 'react';
import type { BoardCursor, ClientMessage, ServerMessage, Viewer } from '@pulseboard/shared';
import type { ConnectionStatus } from '../components/ConnectionBadge';

interface UseBoardSocketOptions {
  onMessage: (message: ServerMessage) => void;
  onReconnect?: () => void;
}

interface BoardSocket {
  status: ConnectionStatus;
  viewers: Viewer[];
  cursors: BoardCursor[];
  send: (message: ClientMessage) => void;
}

export function useBoardSocket(
  boardId: string | undefined,
  { onMessage, onReconnect }: UseBoardSocketOptions,
): BoardSocket {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [cursors, setCursors] = useState<BoardCursor[]>([]);
  const socketRef = useRef<WebSocket | null>(null);

  const onMessageRef = useRef(onMessage);
  const onReconnectRef = useRef(onReconnect);
  onMessageRef.current = onMessage;
  onReconnectRef.current = onReconnect;

  useEffect(() => {
    if (!boardId) return;

    let disposed = false;
    let socket: WebSocket | null = null;
    let attempts = 0;
    let reconnectTimer: number | undefined;
    let heartbeat: number | undefined;
    let hasConnectedBefore = false;

    const clearTimers = () => {
      if (heartbeat !== undefined) window.clearInterval(heartbeat);
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      heartbeat = undefined;
      reconnectTimer = undefined;
    };

    const connect = () => {
      if (disposed) return;
      setStatus('connecting');

      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
      socket = ws;
      socketRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        attempts = 0;
        setStatus('open');
        ws.send(JSON.stringify({ type: 'subscribe', boardId }));
        if (hasConnectedBefore) onReconnectRef.current?.();
        hasConnectedBefore = true;

        heartbeat = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (event) => {
        let message: ServerMessage;
        try {
          message = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        if (message.type === 'ready' || message.type === 'board.viewers') {
          setViewers(message.viewers);
        }
        if (message.type === 'board.cursors') {
          setCursors(message.cursors);
        }
        onMessageRef.current(message);
      };

      ws.onclose = () => {
        if (disposed) return;
        if (heartbeat !== undefined) {
          window.clearInterval(heartbeat);
          heartbeat = undefined;
        }
        if (socketRef.current === ws) socketRef.current = null;
        setStatus('closed');
        setViewers([]);
        setCursors([]);

        const delay = Math.min(8_000, 500 * 2 ** attempts) + Math.random() * 400;
        attempts += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        // The close handler schedules the retry.
      };
    };

    connect();

    return () => {
      disposed = true;
      clearTimers();
      socketRef.current = null;
      socket?.close();
    };
  }, [boardId]);

  const send = useCallback((message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }, []);

  return { status, viewers, cursors, send };
}
