// 關鍵字遮蔽（moderation）。命中的詞整個換成等長的 ＊ 後照常送出，
// 訊息不會被整則擋掉（比直接拒絕友善，也留得住上下文）。
//
// 這份是 demo 清單，正式上線前依公司規範增修即可 — 只要改這個陣列。
const BANNED_WORDS = [
    '笨蛋',
    '白痴',
    '滾開',
    'stupid',
    'idiot',
];

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 英文詞不分大小寫；中文詞完整比對
const patterns = BANNED_WORDS.map(w => new RegExp(escapeRegExp(w), 'gi'));

/**
 * 遮蔽文字中的關鍵字。
 * @returns text 遮蔽後的文字；hit 是否有命中任何關鍵字
 */
export function censor(text: string): { text: string; hit: boolean } {
    let hit = false;
    let out = text;
    for (const re of patterns) {
        out = out.replace(re, (m) => {
            hit = true;
            return '＊'.repeat(m.length);
        });
    }
    return { text: out, hit };
}
