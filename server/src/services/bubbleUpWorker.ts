import { DbClient } from '../db/client.js';

export class BubbleUpWorker {
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly db: DbClient) {}

  start(): void {
    this.timer = setInterval(() => {
      void this.processDue().catch((err) => {
        console.error('[HOI BubbleUp] Error:', err);
      });
    }, 30_000);
    void this.processDue().catch(() => {});
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async processDue(): Promise<number> {
    const res = await this.db.query<{ id: string }>(
      `UPDATE threads
       SET is_seen = FALSE,
           bubbled_up = TRUE,
           bubble_up_at = NULL,
           last_message_at = NOW(),
           updated_at = NOW()
       WHERE trashed_at IS NULL AND bubble_up_at IS NOT NULL AND bubble_up_at <= NOW()
       RETURNING id`
    );
    return res.rows.length;
  }
}
