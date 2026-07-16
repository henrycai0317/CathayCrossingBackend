/**
 * Phase 1 + Phase 2 smoke test — 對著跑起來的伺服器（ws://localhost:3000）驗證：
 *
 * Phase 1：
 *   1. INIT：拿到 id / others / chatHistory
 *   2. ENTER：新玩家加入時舊玩家收到通知
 *   3. UPDATE 轉發 action 欄位（WAVE 等動作同步）
 *   4. CHAT 廣播：含 id / message / timestamp，發話者自己也收得到
 *   5. Rate limit：5 秒內第 4 則被擋，回 ERROR RATE_LIMIT
 *   6. 驗證：空白訊息 / 超過 200 字 / 非字串
 *   7. 聊天歷史：新連線的玩家在 INIT 收到剛剛的訊息
 *   8. LEAVE：玩家斷線時其他人收到通知
 *
 * Phase 2：
 *   9.  /status 端點：在線人數與房間名冊
 *   10. 房間隔離：JOIN_ROOM 後訊息不跨房、each 房有自己的歷史
 *   11. 私訊 whisper：只有對象收到；打錯 ID 回 UNKNOWN_TARGET
 *   12. 關鍵字遮蔽：命中詞被換成 ＊
 *   13. SQLite 落地：訊息（含私訊）寫進 data/chat.db
 *   14. 距離過濾 + retention：另起 CHAT_RANGE=15 的測試伺服器驗證
 *
 * 用法：先 `npm run dev` 啟動伺服器，另開終端機跑 `npm run smoke`
 */
const WebSocket = require('ws');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const URL = process.env.WS_URL || 'ws://localhost:3000';
const HTTP_URL = URL.replace(/^ws/, 'http');
const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

function ok(name, cond, detail) {
    if (cond) { passed++; console.log(`  ✅ ${name}`); }
    else      { failed++; console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}

// 簡易測試客戶端：緩衝所有收到的訊息，可用條件等待
class TestClient {
    constructor(name, url = URL) {
        this.name = name;
        this.url = url;
        this.messages = [];
        this.waiters = [];
    }

    connect() {
        return new Promise((resolve, reject) => {
            this.ws = new WebSocket(this.url);
            this.ws.on('open', resolve);
            this.ws.on('error', reject);
            this.ws.on('message', (raw) => {
                const msg = JSON.parse(raw.toString());
                this.messages.push(msg);
                this.waiters = this.waiters.filter(w => !w.check(msg));
            });
        });
    }

    send(obj) { this.ws.send(JSON.stringify(obj)); }

    // 等待符合條件的訊息（已收到的也算），逾時回 null
    waitFor(predicate, timeoutMs = 2000) {
        const hit = this.messages.find(predicate);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve) => {
            const timer = setTimeout(() => resolve(null), timeoutMs);
            this.waiters.push({
                check: (msg) => {
                    if (!predicate(msg)) return false;
                    clearTimeout(timer);
                    resolve(msg);
                    return true;
                }
            });
        });
    }

    close() { this.ws.close(); }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url);
            if (res.ok) return true;
        } catch (_) { /* 還沒起來，繼續等 */ }
        await sleep(300);
    }
    return false;
}

async function main() {
    console.log(`連線目標: ${URL}\n`);

    // ═══════════════ Phase 1 ═══════════════

    // ── 1. INIT ──────────────────────────────────────────────
    console.log('▶ 1. INIT');
    const A = new TestClient('A');
    await A.connect();
    const initA = await A.waitFor(m => m.type === 'INIT');
    ok('A 收到 INIT', !!initA);
    ok('INIT 含玩家 id', initA && typeof initA.id === 'string' && initA.id.length > 0);
    ok('INIT 含 chatHistory 陣列', initA && Array.isArray(initA.chatHistory));
    ok('INIT 含房間名（預設 OfficeScene）', initA && initA.room === 'OfficeScene');

    // ── 2. ENTER ─────────────────────────────────────────────
    console.log('▶ 2. ENTER');
    const B = new TestClient('B');
    await B.connect();
    const initB = await B.waitFor(m => m.type === 'INIT');
    const enterAtA = await A.waitFor(m => m.type === 'ENTER' && m.id === initB.id);
    ok('B 加入時 A 收到 ENTER', !!enterAtA);
    ok('B 的 INIT.others 含 A', initB.others.some(p => p.id === initA.id));

    // ── 3. UPDATE 轉發 action ────────────────────────────────
    console.log('▶ 3. UPDATE 轉發 action（WAVE）');
    B.send({ type: 'MOVE', action: 'WAVE', position: { x: 1, y: 0, z: 2 }, rotation: 90 });
    const waveAtA = await A.waitFor(m => m.type === 'UPDATE' && m.id === initB.id && m.action === 'WAVE');
    ok('A 收到帶 action=WAVE 的 UPDATE', !!waveAtA);
    ok('UPDATE 保留位置資訊', waveAtA && waveAtA.position && waveAtA.position.x === 1);

    B.send({ type: 'MOVE', position: { x: 2, y: 0, z: 2 }, rotation: 90 });
    const moveAtA = await A.waitFor(m => m.type === 'UPDATE' && m.id === initB.id && m.position && m.position.x === 2);
    ok('純移動的 UPDATE 不帶 action 欄位', moveAtA && moveAtA.action === undefined);

    // ── 4. CHAT 廣播 ─────────────────────────────────────────
    console.log('▶ 4. CHAT 廣播');
    B.send({ type: 'CHAT', message: '  哈囉，午餐吃什麼？  ' });
    const chatAtA = await A.waitFor(m => m.type === 'CHAT' && m.id === initB.id);
    const chatAtB = await B.waitFor(m => m.type === 'CHAT' && m.id === initB.id);
    ok('A 收到 B 的 CHAT', !!chatAtA);
    ok('B 自己也收到（server echo）', !!chatAtB);
    ok('訊息前後空白被 trim', chatAtA && chatAtA.message === '哈囉，午餐吃什麼？');
    ok('CHAT 帶 server timestamp', chatAtA && typeof chatAtA.timestamp === 'number' && chatAtA.timestamp > 0);

    // ── 5. Rate limit ────────────────────────────────────────
    console.log('▶ 5. Rate limit（5 秒 3 則）');
    B.send({ type: 'CHAT', message: '第二則' });
    B.send({ type: 'CHAT', message: '第三則' });
    const third = await A.waitFor(m => m.type === 'CHAT' && m.message === '第三則');
    ok('第 2、3 則正常送達', !!third);

    B.send({ type: 'CHAT', message: '第四則（應被擋）' });
    const rateErr = await B.waitFor(m => m.type === 'ERROR' && m.code === 'RATE_LIMIT');
    ok('第 4 則收到 ERROR RATE_LIMIT', !!rateErr);
    await sleep(300);
    ok('被擋的訊息 A 沒收到', !A.messages.some(m => m.type === 'CHAT' && m.message === '第四則（應被擋）'));

    // ── 6. 訊息驗證 ──────────────────────────────────────────
    console.log('▶ 6. 訊息驗證');
    B.send({ type: 'CHAT', message: '   ' });
    const emptyErr = await B.waitFor(m => m.type === 'ERROR' && m.code === 'EMPTY_MESSAGE');
    ok('空白訊息 → EMPTY_MESSAGE', !!emptyErr);

    B.send({ type: 'CHAT', message: 'x'.repeat(201) });
    const longErr = await B.waitFor(m => m.type === 'ERROR' && m.code === 'MESSAGE_TOO_LONG');
    ok('201 字訊息 → MESSAGE_TOO_LONG', !!longErr);

    B.send({ type: 'CHAT', message: 12345 });
    const typeErr = await B.waitFor(m => m.type === 'ERROR' && m.code === 'INVALID_MESSAGE');
    ok('非字串訊息 → INVALID_MESSAGE', !!typeErr);

    // ── 7. 聊天歷史 ──────────────────────────────────────────
    console.log('▶ 7. 聊天歷史');
    const C = new TestClient('C');
    await C.connect();
    const initC = await C.waitFor(m => m.type === 'INIT');
    ok('C 的 INIT.chatHistory 含之前的訊息',
        initC.chatHistory.some(m => m.message === '哈囉，午餐吃什麼？'));
    ok('歷史訊息不含被 rate limit 擋掉的那則',
        !initC.chatHistory.some(m => m.message === '第四則（應被擋）'));

    // ── 8. LEAVE ─────────────────────────────────────────────
    console.log('▶ 8. LEAVE');
    B.close();
    const leaveAtA = await A.waitFor(m => m.type === 'LEAVE' && m.id === initB.id);
    ok('B 離線時 A 收到 LEAVE', !!leaveAtA);

    // ═══════════════ Phase 2 ═══════════════
    // 目前在線：A、C（都在 OfficeScene）

    // ── 9. /status 端點 ──────────────────────────────────────
    console.log('▶ 9. /status 端點');
    const status = await (await fetch(`${HTTP_URL}/status`)).json();
    ok('/status 回報在線人數', status.players === 2, `players=${status.players}`);
    ok('/status 房間名冊含 A 與 C',
        Array.isArray(status.rooms.OfficeScene)
        && status.rooms.OfficeScene.includes(initA.id)
        && status.rooms.OfficeScene.includes(initC.id));

    // ── 10. 房間隔離（JOIN_ROOM）─────────────────────────────
    console.log('▶ 10. 房間隔離（JOIN_ROOM）');
    C.send({ type: 'JOIN_ROOM', room: 'GameRoom' });
    const roomJoined = await C.waitFor(m => m.type === 'ROOM_JOINED' && m.room === 'GameRoom');
    ok('C 收到 ROOM_JOINED', !!roomJoined);
    const leaveCAtA = await A.waitFor(m => m.type === 'LEAVE' && m.id === initC.id);
    ok('C 換房時，OfficeScene 的 A 收到 LEAVE', !!leaveCAtA);

    C.send({ type: 'CHAT', message: '遊戲房集合！' });
    const gameChatAtC = await C.waitFor(m => m.type === 'CHAT' && m.message === '遊戲房集合！');
    ok('C 在 GameRoom 發話成功（收到 echo）', !!gameChatAtC);
    await sleep(300);
    ok('OfficeScene 的 A 收不到 GameRoom 的訊息',
        !A.messages.some(m => m.type === 'CHAT' && m.message === '遊戲房集合！'));

    const E = new TestClient('E');
    await E.connect();
    const initE = await E.waitFor(m => m.type === 'INIT');
    ok('新玩家 E 的 INIT.others 只有同房的 A（沒有 C）',
        initE.others.some(p => p.id === initA.id) && !initE.others.some(p => p.id === initC.id));

    E.send({ type: 'JOIN_ROOM', room: 'GameRoom' });
    const eJoined = await E.waitFor(m => m.type === 'ROOM_JOINED' && m.room === 'GameRoom');
    ok('E 進 GameRoom 後 others 含 C', eJoined && eJoined.others.some(p => p.id === initC.id));
    ok('GameRoom 有自己的聊天歷史',
        eJoined && eJoined.chatHistory.some(m => m.message === '遊戲房集合！'));

    E.send({ type: 'JOIN_ROOM', room: '' });
    const roomErr = await E.waitFor(m => m.type === 'ERROR' && m.code === 'INVALID_ROOM');
    ok('空白房名 → INVALID_ROOM', !!roomErr);

    // ── 11. 私訊 whisper ─────────────────────────────────────
    console.log('▶ 11. 私訊 whisper');
    A.send({ type: 'CHAT', message: '這是悄悄話', to: initC.id });
    const whisperAtC = await C.waitFor(m => m.type === 'CHAT' && m.whisper === true && m.id === initA.id);
    const whisperEchoAtA = await A.waitFor(m => m.type === 'CHAT' && m.whisper === true && m.id === initA.id);
    ok('C 收到 whisper（標 whisper:true）', !!whisperAtC && whisperAtC.message === '這是悄悄話');
    ok('發話者 A 收到 echo', !!whisperEchoAtA);
    await sleep(300);
    ok('同房的 E 收不到別人的私訊',
        !E.messages.some(m => m.type === 'CHAT' && m.whisper === true));

    A.send({ type: 'CHAT', message: '打錯人', to: 'zzzzzzz' });
    const targetErr = await A.waitFor(m => m.type === 'ERROR' && m.code === 'UNKNOWN_TARGET');
    ok('私訊不存在的玩家 → UNKNOWN_TARGET', !!targetErr);

    // ── 12. 關鍵字遮蔽 ───────────────────────────────────────
    console.log('▶ 12. 關鍵字遮蔽');
    C.send({ type: 'CHAT', message: '你這個笨蛋還敢來' });
    const censoredAtE = await E.waitFor(m => m.type === 'CHAT' && m.id === initC.id && m.message.includes('＊'));
    ok('關鍵字被換成 ＊', !!censoredAtE && censoredAtE.message === '你這個＊＊還敢來',
        censoredAtE && `收到: ${censoredAtE.message}`);
    ok('原字沒有外流', !E.messages.some(m => m.type === 'CHAT' && m.message.includes('笨蛋')));

    // ── 13. SQLite 落地 ──────────────────────────────────────
    console.log('▶ 13. SQLite 落地');
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(ROOT, 'data/chat.db'));
    const pub = db.prepare("SELECT COUNT(*) AS n FROM chat_logs WHERE message = '哈囉，午餐吃什麼？'").get();
    const wis = db.prepare("SELECT COUNT(*) AS n FROM chat_logs WHERE whisper = 1 AND message = '這是悄悄話'").get();
    const masked = db.prepare("SELECT COUNT(*) AS n FROM chat_logs WHERE message LIKE '%笨蛋%'").get();
    db.close();
    ok('公開訊息已寫入 chat_logs', Number(pub.n) >= 1);
    ok('私訊也落地（whisper=1）', Number(wis.n) >= 1);
    ok('落地的是遮蔽後版本（查不到原字）', Number(masked.n) === 0);

    A.close(); C.close(); E.close();

    // ── 14. 距離過濾 + retention（獨立測試伺服器）─────────────
    console.log('▶ 14. 距離過濾 + retention（另起 CHAT_RANGE=15 的伺服器）');
    const rangeDb = path.join(ROOT, 'data/smoke-range.db');
    if (fs.existsSync(rangeDb)) fs.unlinkSync(rangeDb);

    // 預先塞一筆 40 天前的舊訊息，驗證啟動時的 retention 清理
    const seed = new DatabaseSync(rangeDb);
    seed.exec(`CREATE TABLE IF NOT EXISTS chat_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, user_id TEXT NOT NULL,
        message TEXT NOT NULL, whisper INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
    seed.prepare('INSERT INTO chat_logs (room_id, user_id, message, whisper, created_at) VALUES (?,?,?,?,?)')
        .run('OfficeScene', 'oldguy', '舊訊息', 0, Date.now() - 40 * 24 * 60 * 60 * 1000);
    seed.close();

    const proc = spawn(process.execPath, [require.resolve('ts-node/dist/bin'), 'src/index.ts'], {
        cwd: ROOT,
        env: { ...process.env, PORT: '3100', CHAT_RANGE: '15', DB_PATH: 'data/smoke-range.db' },
        stdio: 'ignore',
    });

    const ready = await waitForHttp('http://localhost:3100/');
    ok('測試伺服器啟動（port 3100）', ready);

    if (ready) {
        const RURL = 'ws://localhost:3100';
        const R1 = new TestClient('R1', RURL);
        const R2 = new TestClient('R2', RURL);
        const R3 = new TestClient('R3', RURL);
        await R1.connect(); await R2.connect(); await R3.connect();
        const initR1 = await R1.waitFor(m => m.type === 'INIT');
        const initR2 = await R2.waitFor(m => m.type === 'INIT');
        const initR3 = await R3.waitFor(m => m.type === 'INIT');

        ok('retention：40 天前的舊訊息沒出現在歷史',
            !initR1.chatHistory.some(m => m.message === '舊訊息'));

        // 站位：R1 (0,0,0)、R2 距離 5m、R3 距離 100m
        R1.send({ type: 'MOVE', position: { x: 0, y: 0, z: 0 }, rotation: 0 });
        R2.send({ type: 'MOVE', position: { x: 5, y: 0, z: 0 }, rotation: 0 });
        R3.send({ type: 'MOVE', position: { x: 100, y: 0, z: 0 }, rotation: 0 });
        // 等 R1 看到兩人的位置更新，確定伺服器已記下座標
        await R1.waitFor(m => m.type === 'UPDATE' && m.id === initR2.id);
        await R1.waitFor(m => m.type === 'UPDATE' && m.id === initR3.id);

        R1.send({ type: 'CHAT', message: '附近的人聽得到嗎' });
        const nearHit = await R2.waitFor(m => m.type === 'CHAT' && m.message === '附近的人聽得到嗎');
        ok('15m 內（5m）的 R2 收到', !!nearHit);
        await sleep(300);
        ok('15m 外（100m）的 R3 收不到',
            !R3.messages.some(m => m.type === 'CHAT' && m.message === '附近的人聽得到嗎'));

        // 驗證舊訊息真的從 DB 刪掉（不只是沒進歷史）
        const rdb = new DatabaseSync(rangeDb);
        const oldRows = rdb.prepare("SELECT COUNT(*) AS n FROM chat_logs WHERE message = '舊訊息'").get();
        rdb.close();
        ok('retention：舊訊息已從 DB 實際刪除', Number(oldRows.n) === 0);

        R1.close(); R2.close(); R3.close();
    }
    proc.kill('SIGTERM');

    console.log(`\n結果：${passed} 通過 / ${failed} 失敗`);
    process.exit(failed === 0 ? 0 : 1);
}

main().catch(err => {
    console.error('\n💥 測試無法執行（伺服器有先用 npm run dev 跑起來嗎？）\n', err.message);
    process.exit(1);
});
