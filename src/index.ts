import express from 'express';
import http from 'http';
import { WebSocketServer } from 'ws';
import { CONFIG } from './config';
import { CLIENT_MSG, SERVER_MSG, ERR } from './protocol';
import { PlayerRegistry, send, sendError } from './players';
import { RoomManager } from './rooms';
import { ChatService } from './chat';
import { ChatLogStore } from './db';

const app = express();

// 建立 HTTP 伺服器
const server = http.createServer(app);

// 建立 WebSocket 伺服器
const wss = new WebSocketServer({ server });

// ─── 服務組裝 ───────────────────────────────────────────────
const store = new ChatLogStore(CONFIG.dbPath);
const registry = new PlayerRegistry();
const rooms = new RoomManager(CONFIG.chatHistorySize, (room, limit) => store.recent(room, limit));
const chat = new ChatService(registry, rooms, store);

// 聊天記錄 retention：啟動先清一次，之後定期清
const purged = store.cleanup(CONFIG.chatRetentionDays);
console.log(`[Server] Retention：清除 ${purged} 筆超過 ${CONFIG.chatRetentionDays} 天的聊天記錄`);
setInterval(() => {
    const n = store.cleanup(CONFIG.chatRetentionDays);
    if (n > 0) console.log(`[Server] Retention：清除 ${n} 筆過期聊天記錄`);
}, CONFIG.retentionSweepMs).unref();

// ─── 連線生命週期 ───────────────────────────────────────────
wss.on('connection', (ws) => {
    const player = registry.create(ws, CONFIG.defaultRoom);
    console.log(`[Server] 玩家連線: ${player.id}`);

    // 心跳：收到 pong 代表連線還活著
    ws.on('pong', () => { player.isAlive = true; });

    // 加入預設房間（對同房其他人廣播 ENTER），並回 INIT
    const others = rooms.join(player, CONFIG.defaultRoom);
    send(player, {
        type: SERVER_MSG.INIT,
        id: player.id,
        room: player.room,
        others,
        chatHistory: rooms.history(player.room),
    });

    ws.on('message', (raw) => {
        try {
            const data = JSON.parse(raw.toString());
            console.log(`[Server] 收到來自 ${player.id} 的訊息: type=${data.type}`);

            // 位移同步（action 動作夾帶在 MOVE 裡，例如 WAVE / DANCE / SIT）
            if (data.type === CLIENT_MSG.MOVE) {
                player.position = data.position;
                player.rotation = data.rotation;

                const update: Record<string, unknown> = {
                    type: SERVER_MSG.UPDATE,
                    id: player.id,
                    position: data.position,
                    rotation: data.rotation,
                };
                // 轉發動作欄位，讓其他客戶端能觸發揮手/跳舞/坐下等動畫
                if (typeof data.action === 'string' && data.action.length > 0) {
                    update.action = data.action;
                }
                rooms.broadcast(player.room, update, player.id);
            }

            // 聊天（公開 / 私訊）
            else if (data.type === CLIENT_MSG.CHAT) {
                chat.handle(player, data);
            }

            // 切換房間（OfficeScene ↔ GameRoom）
            else if (data.type === CLIENT_MSG.JOIN_ROOM) {
                if (typeof data.room !== 'string' || data.room.trim().length === 0 || data.room.length > 50) {
                    sendError(player, ERR.INVALID_ROOM, 'room 必須是 1–50 字的字串');
                    return;
                }
                const roomName = data.room.trim();
                const roomOthers = rooms.join(player, roomName);
                send(player, {
                    type: SERVER_MSG.ROOM_JOINED,
                    room: roomName,
                    others: roomOthers,
                    chatHistory: rooms.history(roomName),
                });
                console.log(`[Server] ${player.id} 進入房間: ${roomName}`);
            }

        } catch (e) {
            console.error('[Server] 解析訊息失敗:', e);
        }
    });

    // 斷線處理：從房間移除（廣播 LEAVE）+ 從名冊移除
    ws.on('close', () => {
        console.log(`[Server] 玩家斷線: ${player.id}`);
        rooms.leave(player);
        registry.remove(player.id);
    });

    ws.on('error', (error) => {
        console.error(`[Server] 玩家 ${player.id} 發生錯誤:`, error);
    });
});

// 心跳：定期 ping 所有連線；沒回 pong 的視為死連線並強制斷開，
// 讓 close handler 走正常的清理 + LEAVE 廣播流程
const heartbeatTimer = setInterval(() => {
    for (const player of registry.all()) {
        if (!player.isAlive) {
            console.log(`[Server] 心跳逾時，強制斷開: ${player.id}`);
            player.ws.terminate();
            continue;
        }
        player.isAlive = false;
        player.ws.ping();
    }
}, CONFIG.heartbeatIntervalMs);

wss.on('close', () => clearInterval(heartbeatTimer));

// ─── HTTP 路由 ──────────────────────────────────────────────
app.get('/', (req, res) => {
    res.send('Cathay Crossing Backend is running!');
});

// 線上狀態總覽（手動測試 / 監控用）
app.get('/status', (req, res) => {
    res.json({
        players: registry.count,
        rooms: rooms.summary(),
        chatRange: CONFIG.chatRange,
    });
});

server.listen(CONFIG.port, () => {
    console.log(`[Server] 伺服器已啟動於 http://localhost:${CONFIG.port}`);
    console.log(`[Server] WebSocket 網址: ws://localhost:${CONFIG.port}`);
    console.log(`[Server] 預設房間: ${CONFIG.defaultRoom}｜聊天距離過濾: ${CONFIG.chatRange > 0 ? CONFIG.chatRange + 'm' : '關閉'}｜DB: ${CONFIG.dbPath}`);
});
