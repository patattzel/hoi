import { Router } from 'express';
import { DbClient } from '../db/client.js';
import { AuthedRequest } from '../services/auth.js';
import {
  AiSourceRef,
  callOllamaGenerate,
  checkOllamaHealth,
  getUserAiConfig,
} from '../services/localAi.js';

export function createAiRouter(db: DbClient): Router {
  const router = Router();

  router.get('/ai/status', async (req: AuthedRequest, res, next) => {
    try {
      const cfg = await getUserAiConfig(db, req.user!.id);
      const health = cfg.ollamaUrl ? await checkOllamaHealth(cfg.ollamaUrl) : { reachable: false, models: [] };
      res.json({
        enabled: cfg.enabled,
        ollamaUrl: cfg.ollamaUrl,
        model: cfg.model,
        reachable: health.reachable,
        models: health.models,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/summarize', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const cfg = await getUserAiConfig(db, userId);
      if (!cfg.enabled) {
        res.status(400).json({
          error: 'Lokale KI ist deaktiviert. Aktiviere sie in den Einstellungen mit einer lokalen Ollama-URL.',
        });
        return;
      }

      const threadId = String(req.body?.threadId || '').trim();
      if (!threadId) {
        res.status(400).json({ error: 'threadId erforderlich' });
        return;
      }

      const threadRes = await db.query<{ id: string; subject: string }>(
        `SELECT id, subject FROM threads WHERE id = $1 AND user_id = $2 LIMIT 1`,
        [threadId, userId]
      );
      if (threadRes.rows.length === 0) {
        res.status(404).json({ error: 'Thread nicht gefunden' });
        return;
      }

      const msgRes = await db.query<{
        id: string;
        from_name: string;
        from_email: string;
        text_body: string;
        snippet: string;
        received_at: string;
      }>(
        `SELECT id, from_name, from_email, text_body, snippet, received_at
         FROM messages WHERE thread_id = $1 AND user_id = $2
         ORDER BY received_at ASC LIMIT 20`,
        [threadId, userId]
      );

      const sources: AiSourceRef[] = msgRes.rows.map((m, i) => ({
        threadId,
        messageId: m.id,
        subject: threadRes.rows[0].subject,
        fromName: m.from_name || m.from_email,
        receivedAt: m.received_at,
        excerpt: `[${i + 1}] ${m.snippet || m.text_body.slice(0, 140)}`,
      }));

      const context = msgRes.rows
        .map(
          (m, i) =>
            `[${i + 1}] Von: ${m.from_name || m.from_email} (${m.received_at})\n${m.text_body.slice(0, 1500)}`
        )
        .join('\n\n---\n\n');

      const system =
        'Du bist ein ruhiger, präziser E-Mail-Assistent. Fasse den Thread in 3-5 kurzen Stichpunkten auf Deutsch zusammen. Verweise bei jeder Aussage mit [1], [2] usw. auf die Nachrichtenquelle. Erfinde nichts.';
      const prompt = `Betreff: ${threadRes.rows[0].subject}\n\n${context}`;

      const summary = await callOllamaGenerate(cfg.ollamaUrl, cfg.model, system, prompt);
      res.json({ ok: true, model: cfg.model, summary, sources });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/draft', async (req: AuthedRequest, res, next) => {
    try {
      const user = req.user!;
      const cfg = await getUserAiConfig(db, user.id);
      if (!cfg.enabled) {
        res.status(400).json({ error: 'Lokale KI ist nicht aktiviert.' });
        return;
      }

      const threadId = String(req.body?.threadId || '').trim();
      const instruction = String(req.body?.instruction || 'Freundlich, kurz und klar antworten').trim();
      if (!threadId) {
        res.status(400).json({ error: 'threadId erforderlich' });
        return;
      }

      const msgRes = await db.query<{
        id: string;
        from_name: string;
        from_email: string;
        subject: string;
        text_body: string;
        received_at: string;
      }>(
        `SELECT id, from_name, from_email, subject, text_body, received_at
         FROM messages WHERE thread_id = $1 AND user_id = $2
         ORDER BY received_at DESC LIMIT 5`,
        [threadId, user.id]
      );
      if (msgRes.rows.length === 0) {
        res.status(404).json({ error: 'Keine Nachrichten im Thread gefunden' });
        return;
      }

      const latest = msgRes.rows[0];
      const sources: AiSourceRef[] = msgRes.rows.reverse().map((m, i) => ({
        threadId,
        messageId: m.id,
        subject: m.subject,
        fromName: m.from_name || m.from_email,
        receivedAt: m.received_at,
        excerpt: `[${i + 1}] ${m.text_body.slice(0, 140)}`,
      }));

      const context = msgRes.rows
        .map((m, i) => `[${i + 1}] ${m.from_name || m.from_email}: ${m.text_body.slice(0, 1200)}`)
        .join('\n\n');

      const system = `Schreibe einen E-Mail-Antwortentwurf im Namen von ${user.display_name} (${user.email}). Nur der reine Antworttext ohne Betreffzeile.`;
      const prompt = `Anweisung: ${instruction}\nBetreff: ${latest.subject}\n\nVerlauf:\n${context}`;

      const draft = await callOllamaGenerate(cfg.ollamaUrl, cfg.model, system, prompt);
      res.json({ ok: true, model: cfg.model, draft, sources });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ai/waiting-digest', async (req: AuthedRequest, res, next) => {
    try {
      const userId = req.user!.id;
      const cfg = await getUserAiConfig(db, userId);
      if (!cfg.enabled) {
        res.status(400).json({ error: 'Lokale KI ist nicht aktiviert.' });
        return;
      }

      const rows = await db.query<{
        id: string;
        subject: string;
        snippet: string;
        primary_sender_name: string;
        primary_sender_email: string;
        is_reply_later: boolean;
        is_waiting_on: boolean;
        last_message_at: string;
      }>(
        `SELECT id, subject, snippet, primary_sender_name, primary_sender_email,
                is_reply_later, is_waiting_on, last_message_at
         FROM threads
         WHERE user_id = $1 AND trashed_at IS NULL AND (is_reply_later = TRUE OR is_waiting_on = TRUE)
         ORDER BY last_message_at DESC LIMIT 20`,
        [userId]
      );

      const sources: AiSourceRef[] = rows.rows.map((t, i) => ({
        threadId: t.id,
        subject: t.subject,
        fromName: t.primary_sender_name || t.primary_sender_email,
        receivedAt: t.last_message_at,
        excerpt: `[${i + 1}] ${t.is_reply_later ? 'Antwort offen' : 'Warte auf Antwort'}: ${t.snippet}`,
      }));

      if (rows.rows.length === 0) {
        res.json({
          ok: true,
          model: cfg.model,
          digest: 'Aktuell wartet nichts auf dich — alles erledigt!',
          sources: [],
        });
        return;
      }

      const prompt = rows.rows
        .map(
          (t, i) =>
            `[${i + 1}] (${t.is_reply_later ? 'Später antworten' : 'Warte auf Antwort'}) ${t.subject} — ${t.primary_sender_name || t.primary_sender_email}: ${t.snippet}`
        )
        .join('\n');

      const system =
        'Erstelle eine knappe Übersicht "Was wartet auf mich?" auf Deutsch, gruppiert nach Priorität, mit Quellennummern [1], [2] usw.';
      const digest = await callOllamaGenerate(cfg.ollamaUrl, cfg.model, system, prompt);
      res.json({ ok: true, model: cfg.model, digest, sources });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
