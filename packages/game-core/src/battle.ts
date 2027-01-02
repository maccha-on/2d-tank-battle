import { BASE_FUEL, movementRange, turnFuel, type Character } from "./fuel.ts";
import { maxWindLevel, nextWind, windAcceleration } from "./wind.ts";
import {
	CELL,
	HEIGHT,
	TANK,
	START_X,
	WIDTH,
	columns,
	floodStart,
	woodenBridges,
	ICE,
	STEEL,
	WOOD,
	materialAt,
	movingPlatforms,
	solid,
	landingSites,
	maps,
	terrain,
	type Point,
	type Stage,
} from "./terrain.ts";
export * from "./terrain.ts";
export const STEP = 1 / 120;
const gravity = 620;
const supplyDrawSlots = 6;
export const TARGET_RADIUS = 22;
export const weapons = [
	{ name: "通常弾", damage: 25, radius: 1, tip: "標準の砲撃" },
	{ name: "徹甲弾", damage: 40, radius: 0.3, tip: "高威力・小さな穴" },
	{ name: "爆風弾", damage: 20, radius: 0.5, tip: "周囲の戦車を吹き飛ばす" },
	{ name: "ワープ弾", damage: 0, radius: 0, tip: "着弾した足場へ移動" },
	{ name: "掘削弾", damage: 15, radius: 1, tip: "着弾時の進行方向へ深く掘る" },
] as const;
type Body = Point & { vx: number; vy: number };
export type EliminationReason =
	"knockout" | "fall" | "forfeit" | "disconnect" | "water" | "inactive";
export type Tank = Body & {
	character: Character;
	hp: number;
	maxHp: number;
	ammo: number[];
	boost: boolean;
	team?: Team;
	minesLeft?: number;
	slip?: Direction;
	turretAngle?: number;
	elimination?: EliminationReason;
};
export type Aim = Point & { power: number };
export type Team = "red" | "blue";
export type Direction = -1 | 0 | 1;
export type Flight = Body & { owner: number; weapon: number };
export type BattleEvent = { id: number } & (
	| { kind: "shot" }
	| { kind: "impact"; point: Point; effect: "warp" }
	| {
			kind: "impact";
			point: Point;
			effect: "blast";
			barrel?: Barrel["power"];
			contact: "ground" | "direct" | "mine";
	  }
	| {
			kind: "damage";
			actor: number;
			target: number;
			weapon: number;
			amount: number;
			mine: boolean;
			barrel?: Barrel["power"];
	  }
	| { kind: "item"; actor: number; item: Item["kind"] }
	| { kind: "elimination"; target: number; reason: EliminationReason }
);
type Mine = Point & { owner: number; armed: boolean };
type Practice = {
	target: Point;
	shots: number;
	hits: number;
	last?: { origin: Point; aim: Aim; impact?: Point };
};
export type Item = Point & {
	kind: "回復" | "特殊弾" | "燃料" | "ワープホール";
};
export type Barrel = Point & {
	power: "weak" | "normal" | "strong";
	supply?: boolean;
};

export const barrelPowers = {
	weak: { radius: 1, damage: 15 },
	normal: { radius: 1.5, damage: 35 },
	strong: { radius: 3, damage: 60 },
};
const initialBarrels: Record<Stage, Barrel[]> = {
	mine: [
		{ x: 956, y: 308, power: "weak" },
		{ x: 1244, y: 578, power: "normal" },
		{ x: 286, y: 844, power: "strong" },
		{ x: 2004, y: 1106, power: "normal" },
	],
	ship: [
		{ x: 562, y: 640, power: "weak" },
		{ x: 1450, y: 844, power: "normal" },
		{ x: 964, y: 1060, power: "strong" },
	],
	meadow: [{ x: 1380, y: 776, power: "weak" }],
	sky: [{ x: 1188, y: 584, power: "normal" }],
	warp: [{ x: 708, y: 874, power: "strong" }],
	canyon: [
		{ x: 708, y: 448, power: "weak" },
		{ x: 1812, y: 490, power: "normal" },
		{ x: 1188, y: 1018, power: "strong" },
	],
};

export type Battle = {
	barrels: Barrel[];
	barrelSupplies?: boolean;
	stage: Stage;
	rules?: { mode: "sequential" | "simultaneous"; format: "solo" | "team" };
	round?: number;
	supplySeat?: number;
	water?: number;
	mines?: Mine[];
	shells?: Flight[];
	ground: Uint8Array;
	platformStep?: number;
	events?: BattleEvent[];
	tanks: Tank[];
	active: number;
	turn: number;
	travel: number;
	fuel: number;
	wind: number;
	phase: "move" | "aim" | "flight" | "settle" | "out";
	shell?: Body;
	hit?: Point;
	delay: number;
	weapon: number;
	seed: number;
	items: Item[];
	notice: string;
	practice?: Practice;
};

type EventData<T = BattleEvent> = T extends BattleEvent ? Omit<T, "id"> : never;
export function addEvent(b: Battle, event: EventData): Battle {
	const events = b.events ?? [];
	const isEffect = (kind: BattleEvent["kind"]) =>
		kind === "shot" || kind === "impact";
	const matching = events.filter(
		(entry) => isEffect(entry.kind) === isEffect(event.kind),
	);
	const limit = isEffect(event.kind) ? 24 : 12;
	const oldest = matching.length >= limit ? matching[0]?.id : undefined;
	return {
		...b,
		events: [
			...events.filter((entry) => entry.id !== oldest),
			{ ...event, id: (events.at(-1)?.id ?? 0) + 1 },
		],
	};
}

function initialDrillAmmo(stage: Stage, character: Character) {
	return (stage === "mine" ? 3 : 0) + (character === "dog" ? 1 : 0);
}

function initialWarpAmmo(stage: Stage) {
	if (stage === "warp") return Infinity;
	return stage === "ship" ? 3 : 1;
}

export function createBattle(stage: Stage = "meadow", seed = 1): Battle {
	const ground = terrain(stage);
	const tanks = START_X.map<Tank>((x, i) => ({
		x,
		character: i === 0 ? "cat" : "dog",
		y: maps[stage].start,
		vx: 0,
		vy: 0,
		hp: 100,
		maxHp: 100,
		boost: false,
		ammo: [Infinity, 1, 1, initialWarpAmmo(stage), initialDrillAmmo(stage, i === 0 ? "cat" : "dog")],
	}));
	const sites = landingSites(ground);
	const hole = sites.find(
		(p) => p.x === START_X[0] - 72 && Math.abs(p.y - maps[stage].start) < 40,
	);
	const windSeed = random(seed);
	return {
		stage,
		barrels: initialBarrels[stage].map((barrel) => ({ ...barrel })),
		ground,
		tanks,
		phase: "move",
		active: 0,
		turn: 1,
		fuel: turnFuel("cat"),
		wind: Math.floor(toSample(windSeed) * 3) - 1,
		travel: 0,
		delay: 0,
		weapon: 0,
		seed: windSeed,
		items: hole ? [{ ...hole, kind: "ワープホール" }] : [],
		notice: "",
	};
}

export const characters = {
	cat: "ネコ",
	dog: "イヌ",
	fox: "キツネ",
	strayCat: "ドラネコ",
} satisfies Record<Character, string>;

export function shuffled<T>(items: readonly T[], seed: number) {
	const result = [...items];
	for (let i = result.length - 1; i > 0; i--) {
		seed = random(seed);
		const j = Math.floor(toSample(seed) * (i + 1));
		const value = result[i];
		const other = result[j];
		if (value !== undefined && other !== undefined) {
			result[i] = other;
			result[j] = value;
		}
	}
	return result;
}

export function createOnlineBattle(
	stage: Stage,
	seed: number,
	lineup: { character: Character; team?: Team }[],
	rules: NonNullable<Battle["rules"]> & { barrelSupplies?: boolean },
): Battle {
	const b = createBattle(stage, seed);
	const positions = shuffled(landingSites(b.ground).filter((p) =>
		b.barrels.every((barrel) => Math.hypot(p.x - barrel.x, p.y - barrel.y) > 76)
	), seed);
	const tanks = lineup.map(({ character, team }, i): Tank => {
		const p = positions[i];
		if (!p) throw new Error("開始位置が不足しています");
		const hp = character === "strayCat" ? 120 : 100;
		return {
			...p,
			character,
			team,
			hp,
			maxHp: hp,
			vx: 0,
			vy: 0,
			boost: false,
			minesLeft: character === "fox" ? 2 : 0,
			ammo: [
				Infinity,
				1,
				1,
				initialWarpAmmo(stage),
				initialDrillAmmo(stage, character),
			],
		};
	});
	return {
		...b,
		tanks,
		rules,
		barrelSupplies: rules.barrelSupplies,
		round: 1,
		items: [],
		mines: [],
		fuel: turnFuel(tanks[0]?.character ?? "dog"),
	};
}

export function isAlive(t: Tank) {
	return t.hp > 0 && t.y < HEIGHT;
}

export function battleEnded(b: Battle) {
	const alive = b.tanks.filter(isAlive);
	if (b.rules?.format === "team")
		return new Set(alive.map((t) => t.team)).size <= 1;
	return b.practice ? alive.length === 0 : alive.length <= 1;
}

export function createPractice(
	stage: Stage = "meadow",
	wind = 0,
	seed = 1,
): Battle {
	const {
		tanks: [player, other],
		...battle
	} = createBattle(stage, seed);
	if (!player || !other) throw new Error("練習用の開始位置がありません");
	return {
		...battle,
		wind: Number.isInteger(wind) && Math.abs(wind) <= maxWindLevel(stage) ? wind : 0,
		tanks: [{ ...player, ammo: weapons.map(() => Infinity) }],
		items: [],
		practice: {
			target: { x: other.x, y: other.y - 26 },
			shots: 0,
			hits: 0,
		},
	};
}

export function chooseWeapon(b: Battle, id: number) {
	if (
		(b.phase !== "move" && b.phase !== "aim") ||
		!weapons[id] ||
		!(Number(b.tanks[b.active]?.ammo[id]) > 0)
	)
		return b;
	return { ...b, weapon: id };
}

function random(seed: number) {
	return (Math.imul(1664525, seed) + 1013904223) >>> 0;
}
function toSample(seed: number) {
	return seed / 4294967296;
}
function pick<T>(list: readonly T[], seed: number) {
	return list[Math.floor(toSample(seed) * list.length)];
}
function vacant(b: Battle) {
	return landingSites(b.ground).filter(
		(p) =>
			p.y < (b.water ?? HEIGHT) &&
			[...b.tanks, ...b.items, ...b.barrels].every(
				(q) => Math.hypot(q.x - p.x, q.y - p.y) > 76,
			),
	);
}
function addBarrel(b: Battle, site: Point, seed: number, supply: boolean): Battle {
	const power = pick(["weak", "normal", "strong"] as const, seed) ?? "normal";
	return { ...b, seed, barrels: [...b.barrels, { ...site, power, supply }] };
}

function replenishMine(b: Battle, survivors: number): Battle {
	const seed = random(b.seed);
	const count = toSample(seed) < (survivors - 2) / 8 ? 2 : 1;
	let next = { ...b, seed };
	for (let i = 0; i < count; i++) {
		const locationSeed = random(next.seed);
		const site = pick(vacant(next), locationSeed);
		if (!site) break;
		next = addBarrel(next, site, random(locationSeed), false);
	}
	return next;
}

function spawn(b: Battle): Battle {
	if (b.items.length + b.barrels.filter((barrel) => barrel.supply).length >= 3) return b;
	const seed = random(b.seed),
		site = pick(vacant(b), seed);
	const kinds: (Item["kind"] | "火薬樽")[] = ["回復", "燃料", "特殊弾", "ワープホール"];
	if (b.barrelSupplies && b.stage !== "mine") kinds.push("火薬樽");
	const kind = pick(kinds, random(seed));
	if (!site || !kind) return b;
	if (kind === "火薬樽") return addBarrel(b, site, random(random(seed)), true);
	return { ...b, seed: random(seed), items: [...b.items, { ...site, kind }] };
}

function refreshSupplies(b: Battle, newRound: boolean): Battle {
	if (newRound) {
		const seed = random(b.seed);
		const survivors = b.tanks.flatMap((tank, seat) =>
			isAlive(tank) ? [seat] : [],
		);
		// 各生存者に一枠ずつ割り当て、余った枠は補充なしとする。
		b = {
			...b,
			seed,
			supplySeat: survivors[Math.floor(toSample(seed) * supplyDrawSlots)],
		};
		if (b.stage === "mine") b = replenishMine(b, survivors.length);
	}
	const seat = b.supplySeat;
	if (seat === undefined) return b;
	const tank = b.tanks[seat];
	if (!tank || !isAlive(tank)) return { ...b, supplySeat: undefined };
	if (b.rules?.mode !== "simultaneous" && b.active !== seat) return b;
	return spawn({ ...b, supplySeat: undefined });
}
function collect(b: Battle): Battle {
	for (const item of b.items) {
		const seed = random(b.seed);
		const candidates = b.tanks.flatMap((t, id) => {
			if (
				!isAlive(t) ||
				Math.abs(t.x - item.x) > 32 ||
				Math.abs(t.y - item.y) > 28
			)
				return [];
			if (item.kind === "回復" && t.hp >= t.maxHp) return [];
			if (item.kind === "燃料" && t.boost) return [];
			if (
				item.kind === "特殊弾" &&
				![1, 2, 3, 4].some((i) => Number(t.ammo[i]) < 3)
			)
				return [];
			return [{ id, t }];
		});
		const chosen = pick(candidates, seed);
		if (chosen) {
			const { id, t } = chosen;
			const tank = { ...t };
			const rewardSeed = random(seed);
			let notice = "HPが回復しました";
			switch (item.kind) {
				case "ワープホール": {
					const target = pick(vacant(b), rewardSeed);
					if (!target) continue;
					Object.assign(tank, target, { vx: 0, vy: 0, slip: undefined });
					notice = "ワープホールで移動しました";
					break;
				}
				case "回復":
					if (t.hp >= t.maxHp) continue;
					tank.hp = Math.min(t.maxHp, t.hp + 20);
					break;
				case "燃料":
					if (t.boost) continue;
					tank.boost = true;
					notice = "次の手番から燃料が20増えます";
					break;
				case "特殊弾": {
					const slot = pick(
						[1, 2, 3, 4].filter((i) => Number(t.ammo[i]) < 3),
						rewardSeed,
					);
					if (!slot) continue;
					tank.ammo = t.ammo.map((n, i) => (i === slot ? n + 1 : n));
					notice = `${weapons[slot]?.name}を1発獲得しました`;
					break;
				}
			}
			return addEvent(
				{
					...b,
					seed: rewardSeed,
					notice,
					tanks: b.tanks.map((v, i) => (i === id ? tank : v)),
					items: b.items.filter((v) => v !== item),
				},
				{ kind: "item", actor: id, item: item.kind },
			);
		}
	}
	return b;
}
export function aimFromDrag(start: Point, end: Point): Aim | undefined {
	const dx = start.x - end.x;
	const dy = start.y - end.y;
	const length = Math.hypot(dx, dy);
	if (!Number.isFinite(length) || length < 5) return;
	return { x: dx / length, y: dy / length, power: Math.min(1, length / 300) };
}

export function airborne(b: Battle) {
	return b.tanks.some(
		(t) => isAlive(t) && (t.vy !== 0 || !battleSolid(b, t.x, t.y)),
	);
}

export function battleSolid(b: Battle, x: number, y: number) {
	if (solid(b.ground, x, y)) return true;
	return movingPlatforms(b.stage, b.platformStep).some(
		(platform) =>
			x >= platform.x &&
			x < platform.x + platform.width &&
			y >= platform.y &&
			y < platform.y + platform.height,
	);
}

export function onIce(b: Battle, t: Tank) {
	return t.vy === 0 && materialAt(b.ground, t.x, t.y) === ICE;
}

function advancePlatform(b: Battle): Battle {
	const platforms = movingPlatforms(b.stage, b.platformStep);
	if (!platforms.length) return b;
	const platformStep = ((b.platformStep ?? 0) + 1) % 960;
	const nextPlatforms = movingPlatforms(b.stage, platformStep);
	const tanks = b.tanks.map((t) => {
		if (!isAlive(t)) return t;
		for (const [index, platform] of platforms.entries()) {
			const next = nextPlatforms[index];
			if (!next || t.x < platform.x || t.x >= platform.x + platform.width)
				continue;
			if (t.vy === 0 && t.y >= platform.y && t.y < platform.y + CELL)
				return { ...t, x: t.x + next.x - platform.x, y: next.y };
			if (next.y < platform.y && t.y >= next.y && t.y < platform.y && t.vy >= 0)
				return { ...t, y: next.y, vy: 0 };
		}
		return t;
	});
	return { ...b, platformStep, tanks };
}

export function endMove(b: Battle): Battle {
	return b.phase === "move" && !airborne(b) ? { ...b, phase: "aim" } : b;
}

export function cancelAim(b: Battle): Battle {
	return b.phase === "aim" ? { ...b, phase: "move" } : b;
}

function nextTurn(b: Battle): Battle {
	const seed = random(b.seed);
	const wind = nextWind(b.wind, toSample(seed), maxWindLevel(b.stage));
	if (b.practice)
		return {
			...b,
			phase: "move",
			travel: 0,
			delay: 0,
			hit: undefined,
			seed,
			wind,
		};
	if (battleEnded(b)) return { ...b, phase: "out" };
	const active =
		b.rules?.mode === "simultaneous"
			? b.tanks.findIndex(isAlive)
			: (Array.from(
					{ length: b.tanks.length },
					(_, i) => (b.active + i + 1) % b.tanks.length,
				).find((i) => {
					const t = b.tanks[i];
					return t && isAlive(t);
				}) ?? -1);
	const tank = b.tanks[active];
	if (!tank) return { ...b, phase: "out" };
	const newRound = b.rules?.mode === "simultaneous" || active <= b.active;
	const round = (b.round ?? 1) + (newRound ? 1 : 0);
	const rises = round - floodStart(b.stage) + 1;
	const water =
		(b.rules || b.stage === "ship") && rises > 0
			? Math.max(0, HEIGHT - rises * 38)
			: undefined;
	const next = applyHazards({
		...b,
		weapon: 0,
		notice: "",
		fuel: turnFuel(tank.character, tank.boost),
		active,
		wind,
		seed,
		water,
		round,
		turn: b.turn + 1,
		travel: 0,
		phase: "move",
		hit: undefined,
		delay: 0,
	});
	if (battleEnded(next)) return { ...next, phase: "out" };
	const survivor = next.tanks[active];
	if (survivor && !isAlive(survivor)) {
		const candidate = next.tanks.findIndex((t, i) => i > active && isAlive(t));
		const index = candidate >= 0 ? candidate : next.tanks.findIndex(isAlive);
		const current = next.tanks[index];
		if (current) {
			next.active = index;
			next.fuel = turnFuel(current.character, current.boost);
		}
	}
	return refreshSupplies(next, newRound);
}

export function skip(b: Battle): Battle {
	return (b.phase === "aim" || b.phase === "move") && !airborne(b)
		? nextTurn(b)
		: b;
}

export function fire(b: Battle, aim: Aim): Battle {
	if (
		b.phase !== "aim" ||
		!(aim.power > 0 && aim.power <= 1) ||
		!Number.isFinite(aim.x + aim.y) ||
		Math.abs(Math.hypot(aim.x, aim.y) - 1) > 1e-6
	)
		return b;
	const t = b.tanks[b.active];
	if (
		t?.vy !== 0 ||
		!battleSolid(b, t.x, t.y) ||
		!(Number(t.ammo[b.weapon]) > 0)
	)
		return b;
	const speed = 910 * aim.power;
	const origin = { x: t.x, y: t.y - 25 };
	return addEvent(
		{
			...b,
			phase: "flight",
			notice: "",
			practice: b.practice && {
				...b.practice,
				shots: b.practice.shots + 1,
				last: { origin, aim },
			},
			tanks: b.tanks.map((tank, i) =>
				i !== b.active
					? tank
					: {
							...tank,
							turretAngle: Math.atan2(aim.y, aim.x),
							ammo: tank.ammo.map((n, j) => (j === b.weapon ? n - 1 : n)),
						},
			),
			shell: { ...origin, vx: speed * aim.x, vy: speed * aim.y },
		},
		{ kind: "shot" },
	);
}

function impact(
	b: Battle,
	hit?: Point,
	direct = -1,
	targetHit = false,
	barrel?: Barrel,
	direction?: Point,
): Battle {
	let result: Battle = {
		...b,
		phase: "settle",
		shell: undefined,
		hit,
		delay: 0.85,
	};
	if (b.practice?.last) {
		result.practice = {
			...b.practice,
			hits: b.practice.hits + (targetHit ? 1 : 0),
			last: { ...b.practice.last, impact: hit },
		};
	}
	if (!hit) return { ...result, notice: "砲弾が場外に出ました" };
	if (barrel) return detonate(result, barrel, b.active);
	if (b.weapon === 3) {
		const { x, y } = hit;
		if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT)
			return { ...result, notice: "砲弾が場外に出ました" };
		result = addEvent(result, { kind: "impact", point: hit, effect: "warp" });
		const shooter = b.tanks[b.active];
		if (!shooter || !isAlive(shooter)) return { ...result, notice: "" };
		return collect({
			...result,
			notice: "着弾地点へワープしました",
			tanks: b.tanks.map((t, i) =>
				i === b.active ? { ...t, x, y, vx: 0, vy: 0, slip: undefined } : t,
			),
		});
	}
	return {
		...blast(result, hit, b.weapon, b.active, direct, { direction }),
		notice: targetHit ? "標的に命中しました" : "",
	};
}

function detonate(b: Battle, barrel: Barrel, owner: number) {
	const center = { x: barrel.x, y: barrel.y - 20 };
	const barrels = b.barrels.filter((p) => p !== barrel);
	return blast({ ...b, barrels, hit: center }, center, 0, owner, -1, { barrel: barrel.power });
}

function drillDepth(ground: Uint8Array, hit: Point, direction: Point, maximum: number) {
	// 別の坑道や鉄に達したら、中心線の先にある地形は削らない。
	for (let depth = 0; depth < maximum; depth += CELL / 2) {
		const material = materialAt(
			ground, hit.x + direction.x * depth, hit.y + direction.y * depth,
		);
		if (!material || material === STEEL) return depth;
	}
	return maximum;
}

function blast(
	b: Battle,
	hit: Point,
	index: number,
	owner: number,
	direct: number,
	{ mine = false, barrel, direction }: {
		mine?: boolean;
		barrel?: Barrel["power"];
		direction?: Point;
	} = {},
): Battle {
	const weapon = barrel ? barrelPowers[barrel] : weapons[index] ?? weapons[0];
	const range = (barrel ? weapon.radius : 2) * TANK;
	const multiplier =
		!barrel && !mine && b.tanks[owner]?.character === "strayCat" ? 1.2 : 1;
	let next = addEvent(b, {
		kind: "impact",
		point: hit,
		effect: "blast",
		barrel,
		contact: mine ? "mine" : direct >= 0 ? "direct" : "ground",
	});
	const tanks = b.tanks.map((t, i) => {
		if (!isAlive(t)) return t;
		const dx = t.x - hit.x,
			dy = t.y - 20 - hit.y;
		const strength = Math.max(0, 1 - Math.hypot(dx, dy) / range);
		const damage = Math.round(
			weapon.damage * multiplier * (direct === i ? 1 : strength),
		);
		const force = index === 2 ? strength : 0;
		const hp = b.practice ? t.hp : Math.max(0, t.hp - damage);
		if (hp < t.hp)
			next = addEvent(next, {
				kind: "damage",
				actor: owner,
				target: i,
				weapon: index,
				amount: t.hp - hp,
				mine,
				barrel,
			});
		return {
			...t,
			hp,
			vx: t.vx + Math.sign(dx) * 210 * force,
			vy: t.vy - 168 * force,
		};
	});
	let ground = b.ground;
	const bridges = woodenBridges[b.stage];
	const damagedBridges = new Set<(typeof bridges)[number]>();
	const radius = weapon.radius * TANK;
	const drilling = index === 4 && !barrel;
	const depth = drilling && direction ? drillDepth(ground, hit, direction, 2 * radius) : 0;
	const extent = drilling ? radius + depth : radius;
	for (
		let y = Math.max(0, Math.ceil((hit.y - extent) / CELL) * CELL);
		(!drilling || depth > 0) && y < HEIGHT && y <= hit.y + extent;
		y += CELL
	) {
		const half = drilling ? extent : Math.sqrt(radius ** 2 - (y - hit.y) ** 2);
		const left = Math.max(0, Math.ceil((hit.x - half) / CELL));
		const right = Math.min(columns, Math.floor((hit.x + half) / CELL) + 1);
		const row = (y / CELL) * columns;
		for (let x = left; x < right; x++) {
			const cell = row + x;
			if (!ground[cell] || ground[cell] === STEEL) continue;
			if (drilling && direction) {
				const dx = x * CELL + CELL / 2 - hit.x;
				const dy = y + CELL / 2 - hit.y;
				const forward = dx * direction.x + dy * direction.y;
				const across = dy * direction.x - dx * direction.y;
				if (forward < 0 || forward >= depth || Math.abs(across) >= radius) continue;
			}
			if (ground[cell] === WOOD) {
				const bridge = bridges.find(
					(b) =>
						x * CELL >= b.left &&
						x * CELL < b.right &&
						y >= b.top &&
						y < b.bottom,
				);
				if (bridge) damagedBridges.add(bridge);
			}
			if (ground === b.ground) ground = ground.slice();
			ground[cell] = 0;
		}
	}
	for (const { left, right, top, bottom } of damagedBridges) {
		for (let y = top; y < bottom; y += CELL) {
			const row = (y / CELL) * columns;
			ground.fill(0, row + left / CELL, row + right / CELL);
		}
	}
	return {
		...next,
		ground,
		tanks,
		barrels: b.barrels.filter((p) => solid(ground, p.x, p.y)),
		items: b.items.filter((p) => solid(ground, p.x, p.y)),
	};
}

export function placeMine(b: Battle, owner = b.active): Battle {
	const t = b.tanks[owner];
	if (
		!t ||
		!isAlive(t) ||
		t.character !== "fox" ||
		!t.minesLeft ||
		t.vy !== 0 ||
		!solid(b.ground, t.x, t.y) ||
		b.mines?.some((m) => Math.hypot(m.x - t.x, m.y - t.y) < 18)
	)
		return b;
	return {
		...b,
		mines: [...(b.mines ?? []), { x: t.x, y: t.y, owner, armed: false }],
		tanks: b.tanks.map((tank, i) =>
			i === owner ? { ...tank, minesLeft: (t.minesLeft ?? 0) - 1 } : tank,
		),
	};
}

function applyHazards(b: Battle): Battle {
	let result = b;
	const water = b.water;
	if (water !== undefined) {
		result = {
			...result,
			tanks: result.tanks.map((t) =>
				t.y >= water && t.hp > 0 ? { ...t, hp: 0, elimination: "water" } : t,
			),
			items: result.items.filter((item) => item.y < water),
			barrels: result.barrels.filter((barrel) => barrel.y < water),
			mines: result.mines?.filter((m) => m.y < water),
		};
	}
	if (!result.mines?.length) return result;
	for (const mine of result.mines) {
		if (!solid(result.ground, mine.x, mine.y)) continue;
		const touching = (t: Tank) =>
			isAlive(t) &&
			Math.abs(t.x - mine.x) <= TANK / 2 &&
			Math.abs(t.y - mine.y) < 6;
		const owner = result.tanks[mine.owner];
		if (!mine.armed && owner && touching(owner)) continue;
		const contact = result.tanks.findIndex(touching);
		if (contact < 0) {
			if (!mine.armed)
				result = {
					...result,
					mines: result.mines?.map((m) =>
						m === mine ? { ...m, armed: true } : m,
					),
				};
			continue;
		}
		result = blast(
			{
				...result,
				mines: result.mines?.filter((m) => m !== mine),
				hit: mine,
				notice: "地雷が爆発しました",
			},
			mine,
			0,
			mine.owner,
			contact,
			{ mine: true },
		);
	}
	return {
		...result,
		mines: result.mines?.filter((m) => solid(result.ground, m.x, m.y)),
	};
}

type Collision = { hit?: Point; direct?: number; targetHit?: boolean; barrel?: Barrel; direction?: Point };
function trace(b: Battle, s: Body, owner: number): Body | Collision {
	const vy = s.vy + gravity * STEP;
	const vx = s.vx + windAcceleration(b.wind) * STEP;
	// 1格子より細かく調べ、薄い地面の通り抜けを防ぐ。
	const samples = Math.ceil(Math.hypot(vx, vy) * STEP) || 1;
	for (let i = 1; i <= samples; i++) {
		const x = s.x + (vx * STEP * i) / samples;
		const y = s.y + (vy * STEP * i) / samples;
		if (x < 0 || x >= WIDTH || y >= HEIGHT) return {};
		const barrel = b.barrels.find(
			(p) => Math.abs(x - p.x) <= 16 && y >= p.y - 40 && y <= p.y,
		);
		if (barrel) return { hit: { x, y }, barrel };
		const target = b.practice?.target;
		if (target && Math.hypot(x - target.x, y - target.y) <= TARGET_RADIUS)
			return { hit: { x, y }, targetHit: true };
		const contact = b.tanks.findIndex(
			(t, id) =>
				isAlive(t) &&
				(id !== owner || (vy > 0 && s.vy >= 0 && s.y < t.y - 38)) &&
				Math.abs(x - t.x) <= TANK / 2 &&
				y >= t.y - 38 &&
				y <= t.y,
		);
		const tank = b.tanks[contact];
		if (battleSolid(b, x, y) || tank) {
			const speed = Math.hypot(vx, vy);
			return {
				hit: { x, y },
				direct: tank && y <= tank.y - 14 ? contact : -1,
				direction: speed > 0 ? { x: vx / speed, y: vy / speed } : undefined,
			};
		}
	}
	return { x: s.x + vx * STEP, y: s.y + vy * STEP, vx, vy };
}

function fly(b: Battle): Battle {
	const s = b.shell;
	if (!s) return b;
	const after = trace(b, s, b.active);
	return "vx" in after
		? { ...b, shell: after }
		: impact(b, after.hit, after.direct, after.targetHit, after.barrel, after.direction);
}

export function fireVolley(
	b: Battle,
	shots: readonly ({ weapon: number; aim: Aim } | undefined)[],
): Battle {
	const shells: Flight[] = [];
	let tanks = b.tanks;
	for (const [owner, shot] of shots.entries()) {
		const tank = tanks[owner];
		if (!shot || !tank || !isAlive(tank) || !battleSolid(b, tank.x, tank.y))
			continue;
		const fired = fire(
			{ ...b, tanks, active: owner, phase: "aim", weapon: shot.weapon },
			shot.aim,
		);
		if (!fired.shell) continue;
		shells.push({ ...fired.shell, owner, weapon: shot.weapon });
		tanks = fired.tanks;
	}
	return {
		...(shells.length ? addEvent(b, { kind: "shot" }) : b),
		tanks,
		shells,
		phase: shells.length ? "flight" : "settle",
		delay: shells.length ? 0 : 0.2,
		notice: "",
	};
}

function flyVolley(b: Battle): Battle {
	const shells: Flight[] = [];
	const impacts: { shell: Flight; contact: Collision }[] = [];
	for (const shell of b.shells ?? []) {
		const contact = trace(b, shell, shell.owner);
		if ("vx" in contact) shells.push({ ...shell, ...contact });
		else if (contact.hit) impacts.push({ shell, contact });
	}
	let next: Battle = { ...b, shells };
	for (const { shell, contact } of impacts.filter(
		(v) => v.shell.weapon === 3 && !v.contact.barrel,
	)) {
		next = {
			...impact({ ...next, active: shell.owner, weapon: 3 }, contact.hit),
			active: b.active,
			weapon: b.weapon,
			shells,
		};
	}
	// 先に転位を反映し、移動前の車体への直撃は取り消す。
	const detonated = new Set<Barrel>();
	for (const { shell, contact } of impacts) {
		if (contact.barrel) {
			if (!detonated.has(contact.barrel)) {
				next = detonate(next, contact.barrel, shell.owner);
				detonated.add(contact.barrel);
			}
			continue;
		}
		if (shell.weapon === 3) continue;
		const hit = contact.hit;
		if (!hit) continue;
		const direct = contact.direct ?? -1,
			tank = next.tanks[direct];
		const struck =
			tank &&
			Math.abs(tank.x - hit.x) <= TANK / 2 &&
			tank.y - 14 >= hit.y &&
			tank.y - 38 <= hit.y;
		next = {
			...blast(next, hit, shell.weapon, shell.owner, struck ? direct : -1, {
				direction: contact.direction,
			}),
			hit,
		};
	}
	const moves = moveGroup(next, [], [], []);
	return {
		...moves.battle,
		phase: shells.length ? "flight" : "settle",
		delay: shells.length ? 0 : 0.85,
	};
}

export function moveGroup(
	b: Battle,
	directions: readonly Direction[],
	spent: readonly number[],
	budgets: readonly number[],
	interact = true,
) {
	const travel = b.tanks.map((_, i) => spent[i] ?? 0);
	const tanks = b.tanks.map((tank, id) => {
		if (!isAlive(tank)) return tank;
		let { x, y, vy, vx, slip } = tank;
		const direction = directions[id] ?? 0;
		const used = travel[id] ?? 0;
		const maxTravel = TANK * movementRange(budgets[id] ?? 0);
		if (vy < 0) {
			const ny = y + vy * STEP;
			if (battleSolid(b, x, ny - 38)) vy = 0;
			else y = ny;
		}
		if (vx) {
			const nx = x + vx * STEP;
			if (!battleSolid(b, nx, y - 2)) x = nx;
			else vx = 0;
		}
		if (vy === 0 && battleSolid(b, x, y)) {
			const sliding = materialAt(b.ground, x, y) === ICE;
			const heading = sliding ? slip || direction || 1 : direction;
			const dx =
				heading *
				(sliding
					? 160 * STEP
					: Math.min(120 * STEP, Math.max(0, maxTravel - used)));
			const nx = x + dx;
			if (dx) {
				// 格子の段差を含め、前方8pxの高低差で登坂を判定する。
				const ahead = nx + heading * 8;
				if (!battleSolid(b, ahead, y - 8) && !battleSolid(b, nx, y - 4)) {
					if (battleSolid(b, nx, y - 1)) y -= CELL;
					if (!battleSolid(b, nx, y) && battleSolid(b, nx, y + CELL)) y += CELL;
					x = nx;
					if (!sliding) travel[id] = used + Math.abs(dx);
					slip = materialAt(b.ground, x, y) === ICE ? heading : undefined;
				} else slip = undefined;
			}
		}
		if (vy < 0 || !battleSolid(b, x, y)) {
			const rising = vy < 0;
			vy += gravity * STEP;
			if (rising) return { ...tank, x, y, vx, vy };
			const end = y + vy * STEP;
			while (y < end && y < HEIGHT && !battleSolid(b, x, y))
				y = Math.min(end, Math.floor(y) + 1);
		}
		if (battleSolid(b, x, y)) vy = 0;
		return { ...tank, x, y, vy, vx: vy === 0 ? 0 : vx, slip };
	});
	const moved = { ...b, tanks };
	return { battle: interact ? collect(applyHazards(moved)) : moved, travel };
}

export function tick(b: Battle, direction: Direction = 0): Battle {
	if (b.phase === "flight") {
		const moved = advancePlatform(b);
		if (moved.shells) return flyVolley(moved);
		return fly(
			airborne(moved) || moved.tanks.some((t) => isAlive(t) && onIce(moved, t))
				? moveGroup(moved, [], [], []).battle
				: moved,
		);
	}
	if (b.phase === "out") return b;
	if (
		(b.phase === "aim" || (b.phase === "move" && !direction)) &&
		!airborne(b) &&
		!b.tanks.some((t) => isAlive(t) && onIce(b, t))
	)
		return b;
	if (b.phase === "settle") b = advancePlatform(b);
	const directions: Direction[] = [],
		spent: number[] = [],
		budgets: number[] = [];
	directions[b.active] = b.phase === "move" ? direction : 0;
	spent[b.active] = b.travel;
	budgets[b.active] = b.fuel;
	const { battle, travel } = moveGroup(b, directions, spent, budgets);
	const updated = { ...battle, travel: travel[b.active] ?? b.travel };
	if (b.phase !== "settle" && battleEnded(updated) && !airborne(updated))
		return { ...updated, phase: "out" };
	if (b.phase !== "settle") return updated;
	updated.delay = Math.max(0, b.delay - STEP);
	return updated.delay === 0 && !airborne(updated)
		? nextTurn({ ...updated, shells: undefined })
		: updated;
}

export function fuelLeft(b: Battle) {
	return Math.max(
		0,
		Math.ceil(
			b.fuel - (b.travel * BASE_FUEL) / (TANK * movementRange(BASE_FUEL)),
		),
	);
}
