import { config } from './config.js';
import { getDb } from './db/client.js';
import { runMigrations } from './db/schema.js';
import { seedDemoDataIfEmpty } from './db/seed.js';
import { ImapSyncWorker } from './services/imapWorker.js';
import { BubbleUpWorker } from './services/bubbleUpWorker.js';
import { createApp } from './app.js';

async function main(): Promise<void> {
  const db = await getDb();
  await runMigrations(db);

  if (config.demoMode) {
    const seeded = await seedDemoDataIfEmpty(db);
    if (seeded) {
      console.log('[HOI] Demo-Postfach wurde mit Beispiel-E-Mails befüllt.');
    }
  }

  const imapWorker = new ImapSyncWorker(db);
  const bubbleUpWorker = new BubbleUpWorker(db);

  imapWorker.start();
  bubbleUpWorker.start();

  const app = createApp(db, imapWorker, bubbleUpWorker);

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[HOI] Server läuft auf http://0.0.0.0:${config.port} (DB: ${db.backend}, Cloudron: ${config.cloudron.isCloudron}, Demo: ${config.demoMode})`
    );
  });

  const shutdown = async () => {
    console.log('[HOI] Beende Server...');
    imapWorker.stop();
    bubbleUpWorker.stop();
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error('[HOI] Fatal startup error:', err);
  process.exit(1);
});
