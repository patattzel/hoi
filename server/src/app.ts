import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Express, NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { DbClient } from './db/client.js';
import { createApiRouter } from './routes/api.js';
import { createWorldPublicRouter } from './routes/worldPublic.js';
import { ImapSyncWorker } from './services/imapWorker.js';
import { BubbleUpWorker } from './services/bubbleUpWorker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(
  db: DbClient,
  imapWorker: ImapSyncWorker,
  bubbleUpWorker: BubbleUpWorker
): Express {
  const app = express();

  // Trust Cloudron nginx reverse proxy headers (X-Forwarded-Proto, X-Forwarded-For)
  app.set('trust proxy', 1);

  app.use(cors({ origin: true, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Public HOI World blog & RSS feed
  app.use('/', createWorldPublicRouter(db));

  // Main REST API
  app.use('/api', createApiRouter(db, imapWorker, bubbleUpWorker));

  // Serve built Vite frontend in production / Cloudron
  const candidateWebDirs = [
    path.resolve(__dirname, '../../web/dist'),
    path.resolve(__dirname, '../../../web/dist'),
    '/app/code/web/dist',
  ];
  const webDistDir = candidateWebDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  if (webDistDir) {
    app.use(express.static(webDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/world')) {
        next();
        return;
      }
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { statusCode?: number }).statusCode || 500;
    const message = err instanceof Error ? err.message : 'Interner Serverfehler';
    if (status >= 500) {
      console.error('[HOI Error]', err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}
