import { WebSocket } from 'ws';
import { Vec3 } from './protocol';

export interface Player {
    id: string;
    ws: WebSocket;
    room: string;
    position?: Vec3;
    rotation?: number;
    isAlive: boolean;    // 心跳：收到 pong 就設回 true
    chatTimes: number[]; // rate limit：最近發話的時間戳
}

/** 對單一玩家送 JSON 訊息（連線已關則靜默略過） */
export function send(player: Player, data: unknown) {
    if (player.ws.readyState !== WebSocket.OPEN) return;
    player.ws.send(JSON.stringify(data));
}

/** 只回給單一玩家的錯誤訊息 */
export function sendError(player: Player, code: string, message: string) {
    send(player, { type: 'ERROR', code, message });
}

/** 所有在線玩家的名冊（跨房間） */
export class PlayerRegistry {
    private players = new Map<string, Player>();

    create(ws: WebSocket, room: string): Player {
        const id = Math.random().toString(36).substring(2, 9);
        const player: Player = { id, ws, room, isAlive: true, chatTimes: [] };
        this.players.set(id, player);
        return player;
    }

    get(id: string): Player | undefined { return this.players.get(id); }

    remove(id: string) { this.players.delete(id); }

    all(): IterableIterator<Player> { return this.players.values(); }

    get count(): number { return this.players.size; }
}
