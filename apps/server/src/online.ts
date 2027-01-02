import type { Server as HttpServer } from "node:http";
import {
	addEvent,
	airborne,
	battleSolid,
	battleEnded,
	characters,
	chooseWeapon,
	createOnlineBattle,
	endMove,
	fire,
	fireVolley,
	fuelLeft,
	HEIGHT,
	isAlive,
	maps,
	MAX_PLAYERS,
	normalizePlayerName,
	moveGroup,
	onIce,
	placeMine,
	PLAYER_NAME_HINT,
	ROOM_COUNT,
	shuffled,
	skip,
	STEP,
	tick,
	TURN_MS,
	turnFuel,
	type Action,
	type Battle,
	type BattleFrame,
	type ClientEvents,
	type Direction,
	type EliminationReason,
	type Player,
	type PrivatePreview,
	type Reply,
	type Result,
	type RoomView,
	type ServerEvents,
	type Settings,
	type Tank,
} from "@game-2d-tank/game-core";
import { Server } from "socket.io";

type Draft = {
	battle: Battle;
	direction: Direction;
	path: Direction[];
	mines: number[];
	used: boolean;
	ready: boolean;
	length: number;
	dirty: boolean;
	shot?: { weapon: number; aim: Extract<Action, { kind: "fire" }>["aim"] };
};
type Replay = {
	step: number;
	end: number;
	travel: number[];
	budgets: number[];
};
type Match = {
	id: number;
	players: Player[];
	battle: Battle;
	deadline: number;
	direction: Direction;
	sequences: number[];
	idle: number[];
	used: boolean;
	lastFrame: number;
	dirty: boolean;
	fullGround: boolean;
	drafts?: Draft[];
	replay?: Replay;
	result?: Result;
	lastEliminations: EliminationReason[];
};
type Room = {
	id: number;
	players: Player[];
	settings: Settings;
	match?: Match;
	edited: boolean;
	wins: Map<string, number>;
};
function applyDefaultMode(room: Room) {
	if (!room.edited)
		room.settings = {
			...room.settings,
			mode: room.players.length >= 4 ? "simultaneous" : "sequential",
		};
}
const stepMs = STEP * 1000;
const maxSteps = Math.ceil(TURN_MS / stepMs);
const defaults: Settings = {
	stage: "meadow",
	format: "solo",
	mode: "sequential",
};

function readAction(value: unknown): Action | undefined {
	if (typeof value !== "object" || !value) return;
	const action = value as Record<string, unknown>;
	switch (action.kind) {
		case "move":
			if (
				action.direction === -1 ||
				action.direction === 0 ||
				action.direction === 1
			)
				return { kind: "move", direction: action.direction };
			break;
		case "weapon":
			if (
				typeof action.index === "number" &&
				Number.isInteger(action.index) &&
				action.index >= 0 &&
				action.index < 5
			)
				return { kind: "weapon", index: action.index };
			break;
		case "fire": {
			if (typeof action.aim !== "object" || !action.aim) return;
			const { x, y, power } = action.aim as Record<string, unknown>;
			if (
				typeof x === "number" &&
				typeof y === "number" &&
				typeof power === "number" &&
				Number.isFinite(x) &&
				Number.isFinite(y) &&
				Math.abs(Math.hypot(x, y) - 1) <= 1e-6 &&
				power > 0 &&
				power <= 1
			)
				return { kind: "fire", aim: { x, y, power } };
			break;
		}
		case "skip":
		case "mine":
		case "cancel":
			return { kind: action.kind };
	}
}

function reply(callback: unknown, error?: string) {
	if (typeof callback === "function")
		(callback as Reply)(error ? { error } : {});
}

function wireTank(tank: Tank) {
	const { minesLeft: _, ...publicTank } = tank;
	return {
		...publicTank,
		ammo: tank.ammo.map((n) => (n === Infinity ? null : n)),
	};
}
function makeDraft(b: Battle, seat: number): Draft {
	const tank = b.tanks[seat];
	return {
		battle: {
			...b,
			active: seat,
			weapon: 0,
			travel: 0,
			fuel: turnFuel(tank?.character ?? "dog", tank?.boost),
			items: [],
			mines: [],
		},
		direction: 0,
		path: [],
		mines: [],
		used: false,
		ready: false,
		length: 0,
		dirty: true,
	};
}
function validSettings(value: unknown): value is Settings {
	if (!value || typeof value !== "object") return false;
	const s = value as Record<string, unknown>;
	return (
		typeof s.stage === "string" &&
		Object.hasOwn(maps, s.stage) &&
		(s.barrelSupplies === undefined || typeof s.barrelSupplies === "boolean") &&
		(s.format === "solo" || s.format === "team") &&
		(s.mode === "sequential" || s.mode === "simultaneous")
	);
}

export function attachOnline(server: HttpServer) {
	const io = new Server<ClientEvents, ServerEvents>(server, {
		maxHttpBufferSize: 4096,
		// 似た内容の位置情報と地形をまとめて圧縮する。
		// 既定のレベル6より通信量は増えるが、CPU負荷を抑えるため3にする。
		perMessageDeflate: { zlibDeflateOptions: { level: 3 } },
	});
	const rooms: Room[] = Array.from({ length: ROOM_COUNT }, (_, i) => ({
		id: i + 1,
		players: [],
		settings: { ...defaults },
		edited: false,
		wins: new Map(),
	}));
	let nextId = 0;
	function view(room: Room): RoomView {
		return {
			id: room.id,
			players: room.players.map(({ id, name }) => ({ id, name })),
			settings: room.settings,
			phase: room.match
				? room.match.result
					? "result"
					: "playing"
				: "waiting",
		};
	}
	function roomChanged(room: Room) {
		const shared = view(room);
		for (const { id, character } of room.players)
			io.to(id).emit("room", { ...shared, character });
		io.emit("rooms", rooms.map(view));
	}
	function publishPreview(match: Match, seat: number) {
		const draft = match.drafts?.[seat],
			tank = draft?.battle.tanks[seat],
			player = match.players[seat];
		if (!draft || !tank || !player) return;
		const preview: PrivatePreview = {
			match: match.id,
			turn: match.battle.turn,
			tank: { ...wireTank(tank), minesLeft: tank.minesLeft },
			travel: draft.battle.travel,
			fuel: draft.battle.fuel,
			weapon: draft.battle.weapon,
			locked: draft.ready,
		};
		io.to(player.id).emit("preview", preview);
		draft.dirty = false;
	}
	function publish(room: Room, match: Match, now: number) {
		const b = match.battle;
		const frame: BattleFrame = {
			match: match.id,
			players: match.players,
			result: match.result,
			warning:
				match.players
					.filter(
						(_, i) =>
							match.idle[i] === 2 &&
							match.battle.tanks[i] &&
							isAlive(match.battle.tanks[i]),
					)
					.map((p) => `${p.name}さんは、次も操作がないと脱落します`)
					.join(" ／ ") || undefined,
			remainingMs:
				!match.result && !match.replay && b.phase === "move"
					? Math.max(0, match.deadline - now)
					: 0,
			planning:
				!match.result && match.drafts && !match.replay
					? {
							ready: match.drafts.filter(
								(d, i) => d.ready && b.tanks[i] && isAlive(b.tanks[i]),
							).length,
							eligible: b.tanks.filter(isAlive).length,
						}
					: undefined,
			replay: Boolean(match.replay),
			ground: match.fullGround ? b.ground : undefined,
			state: {
				stage: b.stage,
				platformStep: b.platformStep,
				events: b.events,
				rules: b.rules,
				round: b.round,
				water: b.water,
				active: b.active,
				turn: b.turn,
				travel: b.travel,
				fuel: b.fuel,
				wind: b.wind,
				phase: b.phase,
				shell: b.shell,
				shells: b.shells,
				hit: b.hit,
				delay: b.delay,
				weapon: b.weapon,
				items: b.items,
				barrels: b.barrels,
				barrelSupplies: b.barrelSupplies,
				notice: b.notice,
				tanks: b.tanks.map(wireTank),
			},
		};
		for (const [i, p] of match.players.entries()) {
			if (!room.players.some((member) => member.id === p.id)) continue;
			const state = {
				...frame.state,
				tanks: frame.state.tanks.map((tank, index) =>
					index === i
						? { ...tank, minesLeft: b.tanks[index]?.minesLeft }
						: tank,
				),
			};
			io.to(p.id).emit("battle", { ...frame, state });
		}
		match.lastFrame = now;
		match.dirty = false;
		match.fullGround = false;
	}
	function finish(room: Room, match: Match, now: number) {
		const survivors = match.players.filter((_, i) => {
			const t = match.battle.tanks[i];
			return t && isAlive(t);
		});
		const team =
			match.battle.rules?.format === "team" ? survivors[0]?.team : undefined;
		const winnerId =
			!team && survivors.length === 1 ? (survivors[0]?.id ?? null) : null;
		for (const p of match.players)
			if (p.id === winnerId || (team && p.team === team))
				room.wins.set(p.id, (room.wins.get(p.id) ?? 0) + 1);
		const reasons = new Set(match.lastEliminations);
		match.result = {
			winnerId,
			winnerTeam: team,
			reason:
				reasons.size > 1
					? "multiple"
					: (match.lastEliminations[0] ?? "knockout"),
			players: match.players.map((p, i) => ({
				id: p.id,
				name: p.name,
				hp: match.battle.tanks[i]?.hp ?? 0,
				wins: room.wins.get(p.id) ?? 0,
				elimination: match.battle.tanks[i]?.elimination,
			})),
		};
		match.fullGround = true;
		match.direction = 0;
		match.replay = undefined;
		match.drafts = undefined;
		publish(room, match, now);
		roomChanged(room);
	}
	function prepare(match: Match, now: number) {
		match.deadline = now + TURN_MS;
		match.direction = 0;
		match.used = false;
		match.replay = undefined;
		match.drafts =
			match.battle.rules?.mode === "simultaneous"
				? match.battle.tanks.map((_, i) => makeDraft(match.battle, i))
				: undefined;
	}
	function update(room: Room, match: Match, next: Battle, now: number) {
		const prev = match.battle;
		if (next === prev) return;
		const eliminated: EliminationReason[] = [];
		const tanks = next.tanks.map((tank, i) => {
			const before = prev.tanks[i];
			if (!before || !isAlive(before) || isAlive(tank)) return tank;
			const reason =
				tank.elimination ?? (tank.y >= HEIGHT ? "fall" : "knockout");
			eliminated.push(reason);
			next = addEvent(next, { kind: "elimination", target: i, reason });
			return { ...tank, elimination: reason };
		});
		if (eliminated.length) {
			match.lastEliminations = eliminated;
			next = { ...next, tanks };
		}
		const active = next.tanks[next.active];
		if (
			!match.replay &&
			!match.drafts &&
			next.phase === "move" &&
			active &&
			!isAlive(active) &&
			!battleEnded(next) &&
			!airborne(next)
		) {
			match.battle = next;
			update(room, match, skip(next), now);
			return;
		}
		match.battle = next;
		match.dirty = true;
		if (next.turn !== prev.turn) {
			prepare(match, now);
			match.fullGround = true;
		}
		if (next.ground !== prev.ground) match.fullGround = true;
		if (
			next.phase === "out" ||
			(!match.replay &&
				next.phase === "move" &&
				battleEnded(next) &&
				!airborne(next))
		) {
			finish(room, match, now);
			return;
		}
		if (
			next.phase !== prev.phase ||
			next.turn !== prev.turn ||
			match.fullGround
		) {
			publish(room, match, now);
			if (next.turn !== prev.turn)
				match.drafts?.forEach((_, i) => {
					publishPreview(match, i);
				});
		}
	}
	function eliminate(
		room: Room,
		match: Match,
		seat: number,
		reason: EliminationReason,
		now: number,
	) {
		const tank = match.battle.tanks[seat];
		if (!tank || !isAlive(tank)) return;
		if (seat === match.battle.active) match.direction = 0;
		const b = {
			...match.battle,
			tanks: match.battle.tanks.map((t, i) =>
				i === seat ? { ...t, hp: 0, elimination: reason } : t,
			),
			notice:
				reason === "inactive"
					? "無操作が続いたため脱落しました"
					: reason === "disconnect"
						? "プレイヤーの接続が切れました"
						: "プレイヤーがギブアップしました",
		};
		if (
			!match.replay &&
			!match.drafts &&
			seat === b.active &&
			b.phase === "move" &&
			!airborne(b) &&
			!battleEnded(b)
		) {
			update(room, match, skip(b), now);
		} else {
			update(room, match, b, now);
			if (!match.result) publish(room, match, now);
		}
		if (!match.result) beginReplayIfReady(room, match, now);
	}
	function idleCheck(
		room: Room,
		match: Match,
		seat: number,
		used: boolean,
		now: number,
	) {
		const count = used ? 0 : (match.idle[seat] ?? 0) + 1;
		match.idle[seat] = count;
		if (count === 2) match.dirty = true;
		if (count >= 3) eliminate(room, match, seat, "inactive", now);
	}
	function markInput(match: Match, seat: number) {
		if (match.idle[seat]) {
			match.idle[seat] = 0;
			match.dirty = true;
		}
	}
	function beginReplayIfReady(room: Room, match: Match, now: number) {
		const drafts = match.drafts;
		if (!drafts || match.replay || match.result) return;
		const b = match.battle;
		if (!b.tanks.every((tank, i) => !isAlive(tank) || drafts[i]?.ready)) return;
		match.replay = {
			step: 0,
			travel: b.tanks.map(() => 0),
			budgets: b.tanks.map((t) => turnFuel(t.character, t.boost)),
			end: Math.max(0, ...drafts.map((d) => d.length)),
		};
		publish(room, match, now);
	}
	function planStep(room: Room, match: Match, now: number) {
		const drafts = match.drafts;
		if (!drafts) return;
		if (now >= match.deadline) {
			drafts.forEach((d, i) => {
				const tank = match.battle.tanks[i];
				if (match.result || !tank || !isAlive(tank) || d.ready) return;
				d.ready = true;
				d.length = 0;
				d.mines = [];
				d.shot = undefined;
				idleCheck(room, match, i, d.used, now);
			});
			beginReplayIfReady(room, match, now);
			return;
		}
		for (const [i, d] of drafts.entries()) {
			const tank = d.battle.tanks[i];
			if (d.ready || d.path.length >= maxSteps || !tank || !isAlive(tank))
				continue;
			d.path.push(d.direction);
			if (d.direction) d.length = d.path.length;
			if (
				d.direction ||
				tank.vy ||
				onIce(d.battle, tank) ||
				!battleSolid(d.battle, tank.x, tank.y)
			) {
				const directions: Direction[] = [],
					spent: number[] = [],
					budgets: number[] = [];
				directions[i] = d.direction;
				spent[i] = d.battle.travel;
				budgets[i] = d.battle.fuel;
				const moved = moveGroup(d.battle, directions, spent, budgets, false);
				const after = moved.battle.tanks[i];
				if (after && (tank.x !== after.x || tank.y !== after.y))
					d.length = d.path.length;
				d.battle = { ...moved.battle, travel: moved.travel[i] ?? 0 };
				d.dirty = true;
				if (fuelLeft(d.battle) === 0) d.direction = 0;
			}
		}
	}
	function replayStep(room: Room, match: Match, now: number) {
		const replay = match.replay,
			drafts = match.drafts;
		if (!replay || !drafts) return;
		const b = match.battle;
		if (b.phase !== "move") {
			update(room, match, tick(b), now);
			return;
		}
		let next = b;
		if (replay.step < replay.end || airborne(b)) {
			const dirs = drafts.map((d) =>
				replay.step < d.length ? (d.path[replay.step] ?? 0) : 0,
			);
			for (const [i, draft] of drafts.entries()) {
				if (draft.mines.includes(replay.step)) next = placeMine(next, i);
			}
			const moved = moveGroup(next, dirs, replay.travel, replay.budgets);
			replay.travel = moved.travel;
			replay.step++;
			update(room, match, moved.battle, now);
		} else if (battleEnded(b)) {
			finish(room, match, now);
		} else {
			update(
				room,
				match,
				fireVolley(
					b,
					drafts.map((d) => d.shot),
				),
				now,
			);
		}
	}
	function sequentialStep(room: Room, match: Match, now: number) {
		const b = match.battle;
		if (b.phase === "move" && now >= match.deadline) {
			match.direction = 0;
			if (!airborne(b)) {
				idleCheck(room, match, b.active, match.used, now);
				if (!match.result && b === match.battle)
					update(room, match, skip(b), now);
				return;
			}
		}
		update(room, match, tick(b, match.direction), now);
	}

	let last = performance.now(),
		carry = 0;
	const timer = setInterval(() => {
		const instant = performance.now(),
			now = Date.now();
		carry += Math.min(instant - last, 100);
		last = instant;
		while (carry >= stepMs) {
			carry -= stepMs;
			for (const room of rooms) {
				const m = room.match;
				if (!m || m.result) continue;
				if (m.replay) replayStep(room, m, now);
				else if (m.drafts) planStep(room, m, now);
				else sequentialStep(room, m, now);
			}
		}
		for (const room of rooms) {
			const m = room.match;
			if (!m || m.result || now - m.lastFrame < 40) continue;
			if (m.dirty) publish(room, m, now);
			if (m.drafts && !m.replay) {
				m.drafts.forEach((d, i) => {
					if (d.dirty) publishPreview(m, i);
				});
				m.lastFrame = now;
			}
		}
	}, 12);
	timer.unref();
	server.on("close", () => clearInterval(timer));

	io.on("connection", (socket) => {
		let joined: Room | undefined;
		socket.emit("rooms", rooms.map(view));
		function quit(disconnected: boolean) {
			const room = joined;
			if (!room) return;
			joined = undefined;
			room.players = room.players.filter((p) => p.id !== socket.id);
			const match = room.match;
			if (!room.players.length) {
				room.match = undefined;
				room.settings = { ...defaults };
				room.edited = false;
				room.wins.clear();
			} else if (match && !match.result)
				eliminate(
					room,
					match,
					match.players.findIndex((p) => p.id === socket.id),
					disconnected ? "disconnect" : "forfeit",
					Date.now(),
				);
			if (!room.match) applyDefaultMode(room);
			roomChanged(room);
		}
		socket.on("join", (rawName, id, ack) => {
			if (typeof rawName !== "string")
				return reply(ack, "名前を入力してください");
			const name = normalizePlayerName(rawName);
			if (!name)
				return reply(ack, `名前を入力してください（${PLAYER_NAME_HINT}）`);
			if (joined) return reply(ack, "すでに入室しています");
			const room = rooms.find((r) => r.id === id);
			if (!room) return reply(ack, "部屋を選んでください");
			if (room.match && !room.match.result)
				return reply(ack, "対戦中です。終了をお待ちください");
			if (room.players.length >= MAX_PLAYERS) return reply(ack, "満室です");
			if (room.players.some((p) => p.name === name))
				return reply(ack, "同じ名前の参加者がいます");
			room.players = [
				...room.players,
				{
					id: socket.id,
					name,
					character: room.players.length === 1 ? "dog" : "cat",
				},
			];
			applyDefaultMode(room);
			joined = room;
			reply(ack);
			roomChanged(room);
		});
		socket.on("settings", (settings, ack) => {
			if (
				!joined ||
				joined.players[0]?.id !== socket.id ||
				(joined.match && !joined.match.result) ||
				!validSettings(settings)
			)
				return reply(ack, "対戦設定を変更できません");
			joined.edited ||= settings.mode !== joined.settings.mode;
			joined.settings = {
				stage: settings.stage,
				barrelSupplies: settings.barrelSupplies ?? false,
				format: settings.format,
				mode: settings.mode,
			};
			reply(ack);
			roomChanged(joined);
		});
		socket.on("character", (character, ack) => {
			if (
				!joined ||
				(joined.match && !joined.match.result) ||
				typeof character !== "string" ||
				!Object.hasOwn(characters, character)
			)
				return reply(ack, "動物を変更できません");
			joined.players = joined.players.map((p) =>
				p.id === socket.id ? { ...p, character } : p,
			);
			reply(ack);
			roomChanged(joined);
		});
		socket.on("start", (ack) => {
			const room = joined;
			if (!room || room.players[0]?.id !== socket.id)
				return reply(ack, "ホストだけが開始できます");
			if (room.players.length < 2 || (room.match && !room.match.result))
				return reply(ack, "開始できません");
			if (room.settings.format === "team" && room.players.length % 2)
				return reply(ack, "チーム戦は偶数人数で開始できます");
			const seed = Math.floor(Math.random() * 2 ** 32),
				now = Date.now();
			const players = shuffled(room.players, seed).map(
				(p, i): Player => ({
					...p,
					team:
						room.settings.format === "team"
							? i % 2
								? "blue"
								: "red"
							: undefined,
				}),
			);
			const battle = createOnlineBattle(
				room.settings.stage,
				seed,
				players,
				room.settings,
			);
			const m: Match = {
				id: ++nextId,
				players,
				battle,
				deadline: now,
				direction: 0,
				sequences: players.map(() => -1),
				idle: players.map(() => 0),
				used: false,
				lastFrame: now,
				dirty: false,
				fullGround: true,
				lastEliminations: [],
			};
			room.match = m;
			prepare(m, now);
			roomChanged(room);
			publish(room, m, now);
			m.drafts?.forEach((_, i) => {
				publishPreview(m, i);
			});
			reply(ack);
		});
		socket.on("input", (input, ack) => {
			const room = joined,
				m = room?.match,
				now = Date.now();
			if (
				!room ||
				!m ||
				m.result ||
				m.replay ||
				!input ||
				typeof input !== "object" ||
				input.match !== m.id ||
				input.turn !== m.battle.turn ||
				m.battle.phase !== "move" ||
				now >= m.deadline
			)
				return reply(ack, "現在は操作できません");
			const seat = m.players.findIndex((p) => p.id === socket.id),
				tank = m.battle.tanks[seat],
				draft = m.drafts?.[seat];
			if (!tank || !isAlive(tank) || (!draft && seat !== m.battle.active))
				return reply(ack, "現在は操作できません");
			const action = readAction(input.action);
			if (
				!action ||
				!Number.isSafeInteger(input.sequence) ||
				input.sequence <= (m.sequences[seat] ?? -1)
			)
				return reply(ack, "無効な操作です");
			m.sequences[seat] = input.sequence;
			if (draft) {
				if (action.kind === "cancel" && draft.ready && m.drafts) {
					m.drafts[seat] = makeDraft(m.battle, seat);
					m.drafts[seat].used = true;
					markInput(m, seat);
					publish(room, m, now);
					publishPreview(m, seat);
					reply(ack);
					return;
				}
				if (draft.ready || action.kind === "cancel")
					return reply(ack, "予約を取り消してから操作してください");
				const b = draft.battle;
				if (action.kind === "move") {
					draft.direction = action.direction;
					draft.used ||= Boolean(action.direction);
				}
				if (action.kind === "weapon") {
					const selected = chooseWeapon(b, action.index);
					if (selected === b) return reply(ack, "その弾は使えません");
					draft.battle = selected;
					draft.used = true;
				}
				if (action.kind === "mine") {
					const placed = placeMine(b, seat);
					if (placed === b) return reply(ack, "ここには地雷を置けません");
					draft.battle = placed;
					draft.mines.push(draft.path.length);
					draft.length = Math.max(draft.length, draft.path.length + 1);
					draft.used = true;
				}
				if (action.kind === "fire" || action.kind === "skip") {
					const player = b.tanks[seat];
					if (action.kind === "fire") {
						if (
							!player ||
							player.vy ||
							!battleSolid(b, player.x, player.y) ||
							!(Number(player.ammo[b.weapon]) > 0)
						)
							return reply(ack, "現在は砲撃できません");
						draft.shot = { aim: action.aim, weapon: b.weapon };
					}
					draft.ready = true;
					draft.direction = 0;
					markInput(m, seat);
					publish(room, m, now);
					publishPreview(m, seat);
					beginReplayIfReady(room, m, now);
				} else {
					draft.dirty = true;
					if (draft.used) markInput(m, seat);
				}
				reply(ack);
				return;
			}
			const b = m.battle;
			if (action.kind === "move") {
				m.direction = action.direction;
				m.used ||= Boolean(action.direction);
				if (action.direction) markInput(m, seat);
				reply(ack);
				return;
			}
			if (action.kind === "cancel") return reply(ack, "現在は操作できません");
			const next =
				action.kind === "weapon"
					? chooseWeapon(b, action.index)
					: action.kind === "mine"
						? placeMine(b)
						: action.kind === "skip"
							? skip(b)
							: fire(endMove(b), action.aim);
			if (next === b) return reply(ack, "現在は操作できません");
			m.used = true;
			markInput(m, seat);
			if (action.kind === "fire" || action.kind === "skip") m.direction = 0;
			update(room, m, next, now);
			reply(ack);
		});
		socket.on("forfeit", (ack) => {
			const m = joined?.match,
				seat = m?.players.findIndex((p) => p.id === socket.id) ?? -1;
			if (
				!joined ||
				!m ||
				m.result ||
				seat < 0 ||
				!m.battle.tanks[seat] ||
				!isAlive(m.battle.tanks[seat])
			)
				return reply(ack, "現在はギブアップできません");
			eliminate(joined, m, seat, "forfeit", Date.now());
			reply(ack);
		});
		socket.on("leave", (ack) => {
			quit(false);
			reply(ack);
		});
		socket.on("waiting", (ack) => {
			const room = joined;
			if (!room?.match?.result || room.players[0]?.id !== socket.id)
				return reply(ack, "ホストだけが待機室に戻せます");
			room.match = undefined;
			applyDefaultMode(room);
			roomChanged(room);
			reply(ack);
		});
		socket.on("disconnect", () => quit(true));
	});
	return io;
}
