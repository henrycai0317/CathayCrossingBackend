// 前後端共用的訊息協定定義。
// Unity 端（NetworkManager.cs）目前吃的欄位：INIT{id, others}、
// ENTER{id}、UPDATE{id, position, rotation, action}、LEAVE{id}。
// 多出來的欄位（room / chatHistory / timestamp…）JsonUtility 會忽略，
// 所以協定往後加欄位不會弄壞舊客戶端。

/** Client → Server 訊息型別 */
export const CLIENT_MSG = {
    MOVE: 'MOVE',           // {position, rotation, action?}
    CHAT: 'CHAT',           // {message, to?}  to = 私訊對象玩家 ID
    JOIN_ROOM: 'JOIN_ROOM', // {room}
} as const;

/** Server → Client 訊息型別 */
export const SERVER_MSG = {
    INIT: 'INIT',                // {id, room, others, chatHistory}
    ENTER: 'ENTER',              // {id}（同房間廣播）
    UPDATE: 'UPDATE',            // {id, position, rotation, action?}（同房間廣播）
    CHAT: 'CHAT',                // {id, room, message, timestamp, whisper?}
    LEAVE: 'LEAVE',              // {id}（同房間廣播）
    ROOM_JOINED: 'ROOM_JOINED',  // {room, others, chatHistory}（JOIN_ROOM 的回應）
    ERROR: 'ERROR',              // {code, message}
} as const;

/** ERROR 訊息的 code */
export const ERR = {
    INVALID_MESSAGE: 'INVALID_MESSAGE',
    EMPTY_MESSAGE: 'EMPTY_MESSAGE',
    MESSAGE_TOO_LONG: 'MESSAGE_TOO_LONG',
    RATE_LIMIT: 'RATE_LIMIT',
    UNKNOWN_TARGET: 'UNKNOWN_TARGET',
    INVALID_ROOM: 'INVALID_ROOM',
} as const;

export interface Vec3 { x: number; y: number; z: number; }

/** 一則聊天訊息（廣播與落地共用同一個形狀） */
export interface ChatRecord {
    type: 'CHAT';
    id: string;        // 發話者玩家 ID
    room: string;
    message: string;
    timestamp: number; // server 蓋章（ms）
    whisper?: boolean; // 私訊才有
}
