/**
 * 測試同事：連進後端、出現在指定座標、打招呼、小走動、
 * 對第一位在線玩家發一則私訊，然後留線 3 分鐘把收到的訊息印出來。
 *
 * 用法（在 CathayCrossingBackend 目錄下）：
 *   node scripts/test-buddy.js [x] [z]
 *   例：node scripts/test-buddy.js 24 41.5   ← 出現在 Unity 玩家旁邊
 */
const WebSocket = require('ws');

const HOME = {
    x: Number(process.argv[2] ?? 24.2),
    z: Number(process.argv[3] ?? 41.5),
};

const ws = new WebSocket(process.env.WS_URL || 'ws://localhost:3000');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let firstFriendId = null;

function move(x, z) {
    ws.send(JSON.stringify({ type: 'MOVE', position: { x, y: 0, z }, rotation: 270 }));
}
function chat(message, to) {
    const payload = { type: 'CHAT', message };
    if (to) payload.to = to;
    ws.send(JSON.stringify(payload));
    console.log(`[同事] ${to ? `私訊 ${to}` : '說'}: ${message}`);
}

ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === 'INIT') {
        console.log(`[同事] 上線，ID=${m.id}，同房間還有 ${m.others.length} 人`);
        if (m.others.length > 0) firstFriendId = m.others[0].id;
    }
    if (m.type === 'CHAT') {
        console.log(`[收到聊天] ${m.whisper ? '(私訊) ' : ''}${m.id}: ${m.message}`);
    }
    if (m.type === 'ERROR') console.log(`[伺服器擋下] ${m.code}: ${m.message}`);
});

ws.on('open', async () => {
    move(HOME.x, HOME.z);                       // 現身
    await sleep(1500);
    chat('嗨！我是 Claude 派來的測試同事 😀');

    await sleep(5000);                           // 小走兩步（有動畫的話會走路）
    for (let i = 0; i <= 12; i++) { move(HOME.x, HOME.z + i * 0.1); await sleep(80); }
    for (let i = 12; i >= 0; i--) { move(HOME.x, HOME.z + i * 0.1); await sleep(80); }

    await sleep(2000);
    chat('換你了！按 Enter 打字回我，走近我按 V 可以私訊 👋');

    if (firstFriendId) {
        await sleep(4000);
        chat('這句是私訊，只有你看得到（泡泡是紫色的）', firstFriendId);
    }

    await sleep(180000);                         // 留線 3 分鐘等玩家互動
    console.log('[同事] 下班，掰掰');
    ws.close();
    process.exit(0);
});

ws.on('error', (e) => { console.error('連線失敗（後端有開嗎？）:', e.message); process.exit(1); });
