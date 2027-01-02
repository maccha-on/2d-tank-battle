import type { Character } from "./fuel.ts";
import type { Stage } from "./terrain.ts";
import type { Aim, Battle, EliminationReason, Tank, Team } from "./battle.ts";

export const TURN_MS = 20_000;

export const ROOM_COUNT = 8;
export const MAX_PLAYERS = 6;
export const PLAYER_NAME_HINT = "全角6文字・半角12文字相当まで";

export function normalizePlayerName(rawName: string) {
	const name = rawName.trim().normalize("NFC");
	if (!name || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return;
	let width = 0;
	for (const character of name) {
		width += /^[ -~\uFF61-\uFFDC\uFFE8-\uFFEE]$/u.test(character) ? 1 : 2;
		if (width > 12) return;
	}
	return name;
}

export type Settings = NonNullable<Battle["rules"]> & { stage: Stage; barrelSupplies?: boolean };
export type Player = {
	id: string;
	name: string;
	character: Character;
	team?: Team;
};
export type PrivatePreview = {
	match: number;
	turn: number;
	tank: Omit<Tank, "ammo"> & { ammo: (number | null)[] };
	travel: number;
	fuel: number;
	weapon: number;
	locked: boolean;
};
export type RoomView = {
	id: number;
	settings: Settings;
	players: Pick<Player, "id" | "name">[];
	phase: "waiting" | "playing" | "result";
};
export type JoinedRoomView = RoomView & { character: Character };

export type Action =
	| { kind: "move"; direction: -1 | 0 | 1 }
	| { kind: "weapon"; index: number }
	| { kind: "fire"; aim: Aim }
	| { kind: "skip" }
	| { kind: "mine" }
	| { kind: "cancel" };

export type Input = {
	match: number;
	turn: number;
	sequence: number;
	action: Action;
};
export type Result = {
	winnerId: string | null;
	winnerTeam?: Team;
	reason: EliminationReason | "multiple";
	players: {
		id: string;
		name: string;
		hp: number;
		wins: number;
		elimination?: EliminationReason;
	}[];
};
export type BattleFrame = {
	match: number;
	players: Player[];
	state: Omit<Battle, "ground" | "seed" | "tanks" | "mines" | "supplySeat"> & {
		tanks: (Omit<Battle["tanks"][number], "ammo"> & {
			ammo: (number | null)[];
		})[];
	};
	ground?: Uint8Array | ArrayBuffer;
	remainingMs: number;
	planning?: { ready: number; eligible: number };
	replay?: boolean;
	warning?: string;
	result?: Result;
};
export type Reply = (response: { error?: string }) => void;
export type ClientEvents = {
	join: (name: string, room: number, reply: Reply) => void;
	character: (character: Character, reply: Reply) => void;
	settings: (settings: Settings, reply: Reply) => void;
	start: (reply: Reply) => void;
	input: (input: Input, reply: Reply) => void;
	forfeit: (reply: Reply) => void;
	waiting: (reply: Reply) => void;
	leave: (reply: Reply) => void;
};
export type ServerEvents = {
	room: (room: JoinedRoomView) => void;
	rooms: (rooms: RoomView[]) => void;
	preview: (preview: PrivatePreview) => void;
	battle: (frame: BattleFrame) => void;
};
