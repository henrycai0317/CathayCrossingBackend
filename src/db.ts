import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { ChatRecord } from './protocol';

/**
 * 聊天記錄落地（compliance 需求，SPEC §5.4 的 chat_logs）。
 * 用 Node 內建的 node:sqlite，零額外依賴。
 * 私訊也會落地（whisper=1）供管理員查，但不會出現在公開歷史。
 */
export class ChatLogStore {
    private db: DatabaseSync;

    constructor(dbPath: string) {
        fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
        this.db = new DatabaseSync(dbPath);
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS chat_logs (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                room_id    TEXT    NOT NULL,
                user_id    TEXT    NOT NULL,
                message    TEXT    NOT NULL,
                whisper    INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            )
        `);
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_chat_logs_created ON chat_logs(created_at)');
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_chat_logs_room ON chat_logs(room_id, created_at)');
    }

    insert(record: ChatRecord) {
        this.db.prepare(
            'INSERT INTO chat_logs (room_id, user_id, message, whisper, created_at) VALUES (?, ?, ?, ?, ?)'
        ).run(record.room, record.id, record.message, record.whisper ? 1 : 0, record.timestamp);
    }

    /**
     * 某房間最近 limit 則公開訊息（時間正序）。
     * 伺服器重啟後用來回填記憶體中的聊天歷史，INIT 的 chatHistory 不歸零。
     */
    recent(room: string, limit: number): ChatRecord[] {
        const rows = this.db.prepare(`
            SELECT user_id, message, created_at
            FROM chat_logs
            WHERE room_id = ? AND whisper = 0
            ORDER BY created_at DESC, id DESC
            LIMIT ?
        `).all(room, limit) as Array<{ user_id: string; message: string; created_at: number | bigint }>;

        return rows.reverse().map(r => ({
            type: 'CHAT' as const,
            id: r.user_id,
            room,
            message: r.message,
            timestamp: Number(r.created_at),
        }));
    }

    /**
     * 清除超過保留天數的訊息。
     * @returns 刪除的筆數
     */
    cleanup(retentionDays: number): number {
        const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
        const result = this.db.prepare('DELETE FROM chat_logs WHERE created_at < ?').run(cutoff);
        return Number(result.changes);
    }
}
