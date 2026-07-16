import { Player, send } from './players';
import { ChatRecord, SERVER_MSG } from './protocol';

/**
 * 房間管理：成員名冊、房間範圍廣播、每房的聊天歷史。
 * OfficeScene / GameRoom 各是一個房間；MOVE / CHAT / ENTER / LEAVE
 * 都只在同房間內傳播。
 */
export class RoomManager {
    private members = new Map<string, Set<Player>>();
    private histories = new Map<string, ChatRecord[]>();

    constructor(
        private historySize: number,
        // 房間第一次被使用時，從 DB 撈最近訊息當起始歷史（重啟後不歸零）
        private historyLoader?: (room: string, limit: number) => ChatRecord[],
    ) {}

    membersOf(room: string): Set<Player> {
        let set = this.members.get(room);
        if (!set) {
            set = new Set();
            this.members.set(room, set);
        }
        return set;
    }

    /**
     * 讓玩家加入房間。跨房時對舊房廣播 LEAVE、對新房廣播 ENTER。
     * 已在同房間則是 no-op。
     * @returns 新房間裡其他玩家的摘要（給 INIT / ROOM_JOINED 的 others）
     */
    join(player: Player, room: string): Array<{ id: string; position?: unknown; rotation?: number }> {
        const prevRoom = player.room;
        const alreadyIn = this.members.get(room)?.has(player) ?? false;

        if (!alreadyIn) {
            // 從舊房移除（首次連線時還不在任何房，delete 會是 false）
            const prevSet = this.members.get(prevRoom);
            if (prevSet?.delete(player)) {
                this.broadcast(prevRoom, { type: SERVER_MSG.LEAVE, id: player.id });
            }

            player.room = room;
            this.membersOf(room).add(player);
            this.broadcast(room, { type: SERVER_MSG.ENTER, id: player.id }, player.id);
        }

        return this.othersIn(room, player.id);
    }

    /** 玩家斷線：從所在房間移除並廣播 LEAVE */
    leave(player: Player) {
        const set = this.members.get(player.room);
        if (set?.delete(player)) {
            this.broadcast(player.room, { type: SERVER_MSG.LEAVE, id: player.id });
        }
    }

    /** 廣播給同房間的玩家 */
    broadcast(room: string, data: unknown, excludeId?: string) {
        const set = this.members.get(room);
        if (!set) return;
        for (const p of set) {
            if (p.id !== excludeId) send(p, data);
        }
    }

    /** 房間內其他玩家的摘要（id / 位置 / 朝向） */
    othersIn(room: string, excludeId: string) {
        const result: Array<{ id: string; position?: unknown; rotation?: number }> = [];
        for (const p of this.membersOf(room)) {
            if (p.id === excludeId) continue;
            result.push({ id: p.id, position: p.position, rotation: p.rotation });
        }
        return result;
    }

    /** 房間的聊天歷史（第一次存取時從 DB 回填） */
    history(room: string): ChatRecord[] {
        let list = this.histories.get(room);
        if (!list) {
            list = this.historyLoader ? this.historyLoader(room, this.historySize) : [];
            this.histories.set(room, list);
        }
        return list;
    }

    addHistory(record: ChatRecord) {
        const list = this.history(record.room);
        list.push(record);
        if (list.length > this.historySize) list.shift();
    }

    /** 各房間目前的玩家 ID 清單（給 /status 用） */
    summary(): Record<string, string[]> {
        const result: Record<string, string[]> = {};
        for (const [room, set] of this.members) {
            if (set.size === 0) continue;
            result[room] = Array.from(set).map(p => p.id);
        }
        return result;
    }
}
