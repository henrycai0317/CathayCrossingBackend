import { CONFIG } from './config';
import { Player, PlayerRegistry, send, sendError } from './players';
import { RoomManager } from './rooms';
import { ChatRecord, ERR } from './protocol';
import { censor } from './moderation';
import { ChatLogStore } from './db';

/**
 * 聊天處理：驗證 → 私訊對象檢查 → rate limit → 關鍵字遮蔽 →
 * 落地 → 廣播（房間範圍，可選距離過濾）。
 */
export class ChatService {
    constructor(
        private registry: PlayerRegistry,
        private rooms: RoomManager,
        private store: ChatLogStore,
    ) {}

    handle(player: Player, data: any) {
        // ── 驗證 ─────────────────────────────────────────────
        if (typeof data.message !== 'string') {
            sendError(player, ERR.INVALID_MESSAGE, '訊息格式錯誤：message 必須是字串');
            return;
        }

        let text = data.message.trim();

        if (text.length === 0) {
            sendError(player, ERR.EMPTY_MESSAGE, '訊息不可為空白');
            return;
        }

        if (text.length > CONFIG.chatMaxLength) {
            sendError(player, ERR.MESSAGE_TOO_LONG, `訊息過長（上限 ${CONFIG.chatMaxLength} 字）`);
            return;
        }

        // ── 私訊對象檢查（在 rate limit 之前，打錯 ID 不消耗額度）──
        const isWhisper = typeof data.to === 'string' && data.to.length > 0;
        let target: Player | undefined;
        if (isWhisper) {
            target = this.registry.get(data.to);
            if (!target) {
                sendError(player, ERR.UNKNOWN_TARGET, `找不到玩家 ${data.to}`);
                return;
            }
        }

        // ── Rate limit：滑動視窗 ─────────────────────────────
        const now = Date.now();
        player.chatTimes = player.chatTimes.filter(t => now - t < CONFIG.chatRateWindowMs);
        if (player.chatTimes.length >= CONFIG.chatRateMax) {
            console.log(`[Chat] ${player.id} 觸發聊天 rate limit`);
            sendError(player, ERR.RATE_LIMIT,
                `發言太快了，每 ${CONFIG.chatRateWindowMs / 1000} 秒最多 ${CONFIG.chatRateMax} 則`);
            return;
        }
        player.chatTimes.push(now);

        // ── 關鍵字遮蔽 ───────────────────────────────────────
        const censored = censor(text);
        if (censored.hit) console.log(`[Chat] ${player.id} 的訊息含關鍵字，已遮蔽`);
        text = censored.text;

        // ── 私訊：只送對象 + 發話者 echo，落地但不進公開歷史 ──
        if (isWhisper && target) {
            const record: ChatRecord = {
                type: 'CHAT', id: player.id, room: player.room,
                message: text, timestamp: now, whisper: true,
            };
            send(target, record);
            if (target.id !== player.id) send(player, record);
            this.store.insert(record);
            console.log(`[Chat] ${player.id} 私訊 ${target.id}: ${text}`);
            return;
        }

        // ── 公開訊息：存歷史、落地、房間廣播 ─────────────────
        const record: ChatRecord = {
            type: 'CHAT', id: player.id, room: player.room,
            message: text, timestamp: now,
        };
        this.rooms.addHistory(record);
        this.store.insert(record);
        console.log(`[Chat] ${player.id} @${player.room} 說: ${text}`);

        for (const p of this.rooms.membersOf(player.room)) {
            if (!this.inRange(player, p)) continue;
            send(p, record);
        }
    }

    /**
     * 距離過濾。chatRange <= 0 表示關閉（整房送達）。
     * 發話者自己、以及還沒回報過位置的玩家一律送達，避免漏訊。
     */
    private inRange(sender: Player, receiver: Player): boolean {
        if (CONFIG.chatRange <= 0) return true;
        if (receiver.id === sender.id) return true;
        const a = sender.position;
        const b = receiver.position;
        if (!a || !b) return true;
        const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
        return dx * dx + dy * dy + dz * dz <= CONFIG.chatRange * CONFIG.chatRange;
    }
}
