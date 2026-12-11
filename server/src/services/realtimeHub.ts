import { Response } from 'express';

const clientsByUser = new Map<string, Set<Response>>();

export interface RealtimeMailEvent {
  type: 'connected' | 'mail_sync' | 'accounts_updated' | 'summary_updated';
  accountId?: string;
  synced?: number;
}

export function subscribeUserEvents(userId: string, res: Response): () => void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

  let set = clientsByUser.get(userId);
  if (!set) {
    set = new Set();
    clientsByUser.set(userId, set);
  }
  set.add(res);

  const keepalive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': ping\n\n');
    }
  }, 25_000);
  keepalive.unref?.();

  return () => {
    clearInterval(keepalive);
    const current = clientsByUser.get(userId);
    if (current) {
      current.delete(res);
      if (current.size === 0) {
        clientsByUser.delete(userId);
      }
    }
  };
}

export function emitUserEvent(userId: string, event: RealtimeMailEvent): void {
  const set = clientsByUser.get(userId);
  if (!set || set.size === 0) return;
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of set) {
    if (!res.writableEnded) {
      res.write(payload);
    }
  }
}

export function closeAllRealtimeConnections(): void {
  for (const [, set] of clientsByUser) {
    for (const res of set) {
      try {
        res.end();
      } catch {
        // ignore close errors
      }
    }
  }
  clientsByUser.clear();
}
