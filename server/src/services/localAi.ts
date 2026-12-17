import { DbClient } from '../db/client.js';

export interface AiSourceRef {
  threadId: string;
  messageId?: string;
  subject: string;
  fromName: string;
  receivedAt: string;
  excerpt: string;
}

export interface LocalAiConfig {
  enabled: boolean;
  ollamaUrl: string;
  model: string;
}

export async function getUserAiConfig(db: DbClient, userId: string): Promise<LocalAiConfig> {
  const res = await db.query<{
    ollama_url: string;
    ollama_model: string;
    features_json: Record<string, unknown> | null;
  }>(
    `SELECT COALESCE(ollama_url, '') AS ollama_url,
            COALESCE(ollama_model, 'llama3.2') AS ollama_model,
            features_json
     FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  const ollamaUrl = (row?.ollama_url || process.env.HOI_OLLAMA_URL || '').trim().replace(/\/$/, '');
  const model = (row?.ollama_model || process.env.HOI_OLLAMA_MODEL || 'llama3.2').trim();
  const flagEnabled = Boolean(row?.features_json && row.features_json.ai === true);
  return {
    enabled: Boolean(flagEnabled && ollamaUrl),
    ollamaUrl,
    model,
  };
}

export async function checkOllamaHealth(ollamaUrl: string): Promise<{
  reachable: boolean;
  models: string[];
}> {
  if (!ollamaUrl) return { reachable: false, models: [] };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${ollamaUrl}/api/tags`, { signal: controller.signal });
    if (!res.ok) return { reachable: false, models: [] };
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    return {
      reachable: true,
      models: (data.models || []).map((m) => String(m.name || '')).filter(Boolean),
    };
  } catch {
    return { reachable: false, models: [] };
  } finally {
    clearTimeout(timeout);
  }
}

export async function callOllamaGenerate(
  ollamaUrl: string,
  model: string,
  system: string,
  prompt: string
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(`${ollamaUrl}/api/generate`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        system,
        prompt,
        stream: false,
        options: { temperature: 0.3 },
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama antwortete mit HTTP ${res.status}`);
    }
    const data = (await res.json()) as { response?: string };
    return String(data.response || '').trim();
  } finally {
    clearTimeout(timeout);
  }
}
