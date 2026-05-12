import express from 'express';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';

const app = express();
const port = process.env.PORT || 3000;

// 建立 HTTP 伺服器
const server = http.createServer(app);

// 建立 WebSocket 伺服器
const wss = new WebSocketServer({ server });

interface PlayerData {
    id: string;
    ws: WebSocket;
    position?: { x: number, y: number, z: number };
    rotation?: number;
}

// 儲存目前連線的玩家
const clients = new Map<string, PlayerData>();

wss.on('connection', (ws: WebSocket) => {
    const playerId = Math.random().toString(36).substring(2, 9);
    console.log(`[Server] 玩家連線: ${playerId}`);

    const newPlayer: PlayerData = { id: playerId, ws };
    clients.set(playerId, newPlayer);

    // 1. 告知該玩家他的 ID 以及目前已在線的其他玩家
    const existingPlayers = Array.from(clients.values())
        .filter(p => p.id !== playerId)
        .map(p => ({
            id: p.id,
            position: p.position,
            rotation: p.rotation
        }));

    ws.send(JSON.stringify({
        type: 'INIT',
        id: playerId,
        others: existingPlayers
    }));

    // 2. 告知其他人有新玩家加入
    broadcast({
        type: 'ENTER',
        id: playerId
    }, playerId);

    // 監聽訊息
    ws.on('message', (message: string) => {
        try {
            const data = JSON.parse(message);
            console.log(`[Server] 收到來自 ${playerId} 的訊息: type=${data.type}`);

            // 處理位移同步
            if (data.type === 'MOVE') {
                newPlayer.position = data.position;
                newPlayer.rotation = data.rotation;

                // 廣播給其他玩家 (Broadcast)
                console.log(`[Server] 廣播 ${playerId} 的位置給其他人`);
                broadcast({
                    type: 'UPDATE',
                    id: playerId,
                    position: data.position,
                    rotation: data.rotation
                }, playerId);
            }

            // 處理聊天訊息
            if (data.type === 'CHAT') {
                broadcast({
                    type: 'CHAT',
                    id: playerId,
                    message: data.message
                });
            }

        } catch (e) {
            console.error('[Server] 解析訊息失敗:', e);
        }
    });

    // 斷線處理
    ws.on('close', () => {
        console.log(`[Server] 玩家斷線: ${playerId}`);
        clients.delete(playerId);
        
        // 告知其他人該玩家離開了
        broadcast({
            type: 'LEAVE',
            id: playerId
        });
    });

    ws.on('error', (error) => {
        console.error(`[Server] 玩家 ${playerId} 發生錯誤:`, error);
    });
});

/**
 * 廣播訊息給玩家
 * @param data 要傳送的資料
 * @param excludeId 要排除的玩家 ID (選填)
 */
function broadcast(data: any, excludeId?: string) {
    const payload = JSON.stringify(data);
    clients.forEach((client, id) => {
        if (id !== excludeId && client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(payload);
        }
    });
}

app.get('/', (req, res) => {
    res.send('Cathay Crossing Backend is running!');
});

server.listen(port, () => {
    console.log(`[Server] 伺服器已啟動於 http://localhost:${port}`);
    console.log(`[Server] WebSocket 網址: ws://localhost:${port}`);
});
