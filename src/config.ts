// 伺服器可調參數。標 [env] 的可用環境變數覆寫，方便測試與部署。
function envNum(name: string, fallback: number): number {
    const v = Number(process.env[name]);
    return Number.isFinite(v) ? v : fallback;
}

export const CONFIG = {
    // [env PORT] HTTP / WebSocket 埠號
    port: envNum('PORT', 3000),

    // ── 聊天 ──────────────────────────────────────────────
    // 單則訊息最大長度（字元）
    chatMaxLength: 200,
    // Rate limit：每個玩家在 chatRateWindowMs 內最多 chatRateMax 則
    chatRateMax: 3,
    chatRateWindowMs: 5000,
    // 每個房間保留最近幾則訊息，INIT / ROOM_JOINED 時發給玩家
    chatHistorySize: 20,
    // [env CHAT_RANGE] 距離過濾：0 = 整房廣播；>0 = 只有此距離（公尺）內
    // 的玩家收得到（SPEC 3.6 的「>15m 看不到」可設 15 啟用）
    chatRange: envNum('CHAT_RANGE', 0),

    // ── 房間 ──────────────────────────────────────────────
    // 新連線預設加入的房間（對應 Unity 的 OfficeScene）
    defaultRoom: 'OfficeScene',

    // ── 聊天記錄落地 ──────────────────────────────────────
    // [env DB_PATH] SQLite 檔案位置（相對於執行目錄）
    dbPath: process.env.DB_PATH || 'data/chat.db',
    // [env CHAT_RETENTION_DAYS] 聊天記錄保留天數，過期由 cron 清除
    chatRetentionDays: envNum('CHAT_RETENTION_DAYS', 30),
    // 定期清理的間隔
    retentionSweepMs: 12 * 60 * 60 * 1000,

    // ── 心跳 ──────────────────────────────────────────────
    // 每隔多久 ping 一次；上一輪沒回 pong 的連線視為死連線
    heartbeatIntervalMs: 30000,
};
