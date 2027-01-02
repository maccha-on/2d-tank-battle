import { expect, it } from "vitest";
import {
	airborne,
	createBattle,
	cancelAim,
	chooseWeapon,
	CELL,
	columns,
	endMove,
	fire,
	HEIGHT,
	ICE,
	materialAt,
	movingPlatforms,
	solid,
	STEEL,
	WIDTH,
	skip,
	tick,
	type Battle,
} from "../src/index.js";

function flatBattle() {
	const b = createBattle();
	b.ground = new Uint8Array(b.ground.length);
	b.ground.fill(1, (400 / CELL) * columns);
	b.wind = 0;
	return b;
}

it.each([["weak", 44, 15], ["normal", 66, 35], ["strong", 132, 60]] as const)(
	"火薬樽 %s は固有の半径で地形を削り、距離に応じてダメージを与える",
	(power, radius, damage) => {
		const b = flatBattle();
		b.barrels = [{ x: 800, y: 400, power }];
		b.tanks = b.tanks.map((t, i) => i === 1 ? { ...t, x: 800 + radius / 2 } : t);
		const next = tick({ ...b, phase: "flight", weapon: 1,
			shell: { x: 800, y: 359, vx: 0, vy: 240 } });
		expect(next.barrels).toEqual([]);
		expect(solid(next.ground, 800, 380 + radius - 2)).toBe(false);
		expect(solid(next.ground, 800, 380 + radius + 2)).toBe(true);
		expect(next.events).toContainEqual(expect.objectContaining({
			kind: "damage", barrel: power, amount: Math.round(damage / 2),
		}));
	},
);
it("同時に直撃した樽は一度だけ爆発し、近くの樽は誘爆しない", () => {
	const b = flatBattle();
	b.barrels = [{ x: 800, y: 400, power: "strong" }, { x: 918, y: 400, power: "weak" }];
	const next = tick({ ...b, phase: "flight", shells: [0, 1].map(owner => ({
		x: 800, y: 359, vx: 0, vy: 240, owner, weapon: 0,
	})) });
	expect(next.barrels).toEqual([]);
	expect(next.events?.filter(e => e.kind === "impact" && e.effect === "blast" && e.barrel)).toHaveLength(1);
});

it("履帯への命中は車体への直撃より低い爆風ダメージになる", () => {
	const b = flatBattle();
	const shootAt = (y: number) =>
		tick({
			...b,
			phase: "flight",
			shell: { x: 1260, y, vx: 900, vy: 0 },
		});
	const direct = shootAt(380);
	const tread = shootAt(393);
	expect(direct.tanks[1]?.hp).toBe(75);
	expect(tread.tanks[1]?.hp).toBeGreaterThan(75);
	expect(tread.tanks[1]?.hp).toBeLessThan(100);
	expect(direct.events).toContainEqual(
		expect.objectContaining({ kind: "impact", contact: "direct" }),
	);
	expect(tread.events).toContainEqual(
		expect.objectContaining({ kind: "impact", contact: "ground" }),
	);
});

it("場外へ落ちた射手を飛行中のワープ弾で復活させない", () => {
	const b = createBattle("warp");
	const player = b.tanks[0];
	if (!player) throw new Error("戦車がありません");
	b.tanks[0] = { ...player, y: HEIGHT };
	const after = tick({
		...b,
		phase: "flight",
		shells: [{ x: 1284, y: 511, vx: 0, vy: 200, owner: 0, weapon: 3 }],
	});
	expect(after.tanks[0]?.y).toBe(HEIGHT);
	expect(after.events?.some((event) => event.kind === "impact")).toBe(true);
});

it("見えない壁で止まらず、自分の移動でマップ端から落ちる", () => {
	let b = flatBattle();
	const player = b.tanks[0];
	if (!player) throw new Error("戦車がありません");
	b.tanks[0] = { ...player, x: 2, y: 400 };
	for (let i = 0; i < 5; i++) b = tick(b, -1);
	expect(b.tanks[0]?.x).toBeLessThan(0);
	expect(airborne(b)).toBe(true);
	for (let i = 0; i < 190; i++) b = tick(b);
	expect(b.phase).toBe("out");
	expect(b.tanks[0]?.y).toBeGreaterThanOrEqual(HEIGHT);
});

it.each([20, 480])(
	"新しい爆風で押された戦車は平地または端へ移動する（x=%s）",
	(x) => {
		let b = flatBattle();
		const target = b.tanks[1];
		if (!target) throw new Error("戦車がありません");
		b.tanks[1] = { ...target, x };
		b = tick({
			...b,
			phase: "flight",
			weapon: 2,
			shell: { x: x + 26, y: 380, vx: -900, vy: 0 },
		});
		expect(b.phase).toBe("settle");
		for (let i = 0; i < (x === 20 ? 250 : 125); i++) b = tick(b);
		const pushed = b.tanks[1];
		if (!pushed) throw new Error("戦車がありません");
		if (x === 20) {
			expect(pushed.x).toBeLessThan(0);
			expect(pushed.y).toBeGreaterThanOrEqual(HEIGHT);
		} else {
			expect(x - pushed.x).toBeGreaterThan(58);
			expect(x - pushed.x).toBeLessThan(73);
		}
	},
);

it("水面より上にワープ先がないときはワープホールが残る", () => {
	const b = flatBattle();
	const player = b.tanks[0];
	if (!player) throw new Error("戦車がありません");
	b.tanks[0] = { ...player, x: 500, y: 200 };
	b.water = 300;
	b.items = [{ x: 500, y: 200, kind: "ワープホール" }];
	const after = tick(b);
	expect(after.tanks[0]?.y).toBeLessThan(300);
	expect(after.items).toEqual(b.items);
});

it("敵のHPが0になっても最後の戦車の落下を待つ", () => {
	let b = flatBattle();
	b.ground.fill(0);
	b.tanks = b.tanks.map((t, i) => ({
		...t,
		hp: i === 0 ? 100 : 0,
		y: HEIGHT - 8,
	}));
	b = tick({ ...b, phase: "settle", delay: 0 });
	expect(b.phase).toBe("settle");
	for (let i = 0; i < 24; i++) b = tick(b);
	expect(b.phase).toBe("out");
	expect(b.tanks[0]?.y).toBeGreaterThanOrEqual(HEIGHT);
});

function land(b: Battle, x: number, y: number) {
	return tick({
		...b,
		phase: "flight",
		shell: { x, y: y - 1, vx: 0, vy: 180 },
	});
}
it("鉄壁には着弾しても壁を削らない", () => {
	const b = createBattle("warp");
	const hit = land(b, 1124, 680);
	expect(hit.phase).toBe("settle");
	expect(materialAt(hit.ground, 1124, 680)).toBe(STEEL);
});

it("氷の上では燃料がない状態でも滑り、逆入力で止まれない", () => {
	const b = flatBattle();
	const player = b.tanks[0];
	if (!player) throw new Error("戦車がありません");
	const row = (player.y / CELL) * columns;
	b.ground.fill(ICE, row, row + columns);
	b.tanks[0] = { ...player, slip: 1 };
	b.fuel = 0;
	const after = tick(b, -1);
	expect(after.tanks[0]?.x).toBeGreaterThan(player.x);
	expect(after.travel).toBe(0);
});

it.each([
	["sky", 0],
	["sky", 1],
	["warp", 0],
] as const)("%s の可動足場 %i は着弾後に戦車を運ぶ", (stage, index) => {
	const b = createBattle(stage);
	const platform = movingPlatforms(stage)[index];
	const player = b.tanks[0];
	if (!platform || !player) throw new Error("足場か戦車がありません");
	b.tanks[0] = { ...player, x: platform.x + 40, y: platform.y };
	expect(airborne(b)).toBe(false);
	const first = tick({ ...b, phase: "settle", delay: 0.85 });
	const after = tick(first);
	const next = movingPlatforms(stage, after.platformStep)[index];
	expect(next).not.toEqual(platform);
	expect(after.tanks[0]).toMatchObject({
		x: (next?.x ?? 0) + 40,
		y: next?.y,
		vy: 0,
	});
	expect(after.ground).toBe(b.ground);
});
it.each([
	[0, 2016, 328],
	[1, 684, 380],
] as const)("群島で島の端から鉄の足場 %i へ降りられる", (index, x, y) => {
	for (const platformStep of [240, 720]) {
		let b = createBattle("sky");
		const player = b.tanks[0];
		const platform = movingPlatforms("sky", platformStep)[index];
		if (!player || !platform) throw new Error("足場か戦車がありません");
		b.platformStep = platformStep;
		b.tanks[0] = { ...player, x, y };
		for (let i = 0; i < 150; i++) b = tick(b, b.tanks[0]?.y === y ? -1 : 0);
		expect(b.tanks[0]).toMatchObject({ y: platform.y, vy: 0 });
	}
});
it("照準の取消後は残り燃料で移動を続ける", () => {
	const b = tick(createBattle(), 1);
	expect(tick(cancelAim(endMove(b)), 1).travel).toBe(2);
});
it("弾は発射時だけ消費し、手番が変わると通常弾に戻す", () => {
	const initial = createBattle();
	expect(chooseWeapon(initial, 4)).toBe(initial);
	let b = fire(endMove(chooseWeapon(initial, 1)), { x: 0, y: 1, power: 0.5 });
	expect(b.tanks[0]?.ammo[1]).toBe(0);
	expect(initial.tanks[0]?.ammo[1]).toBe(1);
	for (let i = 0; i < 200; i++) b = tick(b);
	expect(b.weapon).toBe(0);
	expect(b.active).toBe(1);
	const next = skip(b);
	expect(chooseWeapon(next, 1)).toBe(next);
});
it("徹甲弾は直撃40、爆風弾は周囲を吹き飛ばす", () => {
	const b = createBattle();
	expect(land(chooseWeapon(b, 1), 1284, 362).tanks[1]?.hp).toBe(60);
	const blast = land(chooseWeapon(b, 2), 1240, 412);
	expect(blast.tanks[1]?.vx).toBeGreaterThan(0);
	expect(blast.tanks[1]?.vy).toBeLessThan(0);
});
it("掘削弾は通常弾と同じ幅で着弾点から2倍の深さまで掘る", () => {
	const b = flatBattle();
	const normal = land(b, 800, 400);
	const drill = land({ ...b, weapon: 4 }, 800, 400);
	expect(solid(normal.ground, 800, 446)).toBe(true);
	expect(solid(drill.ground, 800, 486)).toBe(false);
	expect(solid(drill.ground, 800, 490)).toBe(true);
	expect(solid(drill.ground, 842, 420)).toBe(false);
	expect(solid(drill.ground, 844, 420)).toBe(true);
});

it.each([0, STEEL] as const)("同時操作の掘削弾は横に掘り進み、空洞または鉄で止まる (%i)", (barrier) => {
	const b = flatBattle();
	for (let y = 400; y < HEIGHT; y += CELL) {
		const row = (y / CELL) * columns;
		b.ground.fill(0, row, row + 800 / CELL);
		b.ground[row + 840 / CELL] = barrier;
	}
	const next = tick({
		...b,
		phase: "flight",
		shells: [{ x: 799, y: 600, vx: 240, vy: 0, owner: 0, weapon: 4 }],
	});
	expect(solid(next.ground, 838, 600)).toBe(false);
	expect(materialAt(next.ground, 840, 600)).toBe(barrier);
	expect(solid(next.ground, 846, 600)).toBe(true);
});
it("ワープ弾は足場に移動し、地形を変えない", () => {
	const b = chooseWeapon(createBattle(), 3);
	const result = land(b, 540, 140);
	expect(result.hit?.x).toBeCloseTo(540, 0);
	expect(result.tanks[0]).toMatchObject({ ...result.hit, hp: 100 });
	expect(result.ground).toBe(b.ground);
});
it("戦車幅より狭い鉄壁への着弾でもワープする", () => {
	const b = chooseWeapon(createBattle("warp"), 3);
	const result = land(b, 1124, 680);
	expect(result.hit).toBeDefined();
	expect(result.tanks[0]).toMatchObject({ ...result.hit, hp: 100 });
	expect(result.notice).toBe("着弾地点へワープしました");
});
it("水没した足場へワープし、移動後に水没する", () => {
	const b = chooseWeapon(createBattle(), 3);
	b.tanks = b.tanks.map((tank, i) =>
		i === 0 ? { ...tank, x: 540, y: 190 } : { ...tank, x: 1740, y: 210 },
	);
	b.water = 300;
	const result = land(b, 396, 400);
	expect(result.hit?.y).toBeGreaterThan(b.water);
	expect(result.tanks[0]).toMatchObject({ ...result.hit, hp: 100 });
	expect(tick(result).tanks[0]).toMatchObject({ hp: 0, elimination: "water" });
});
it("場外に出たワープ弾は射手を移動させない", () => {
	const b = fire(endMove(chooseWeapon(createBattle(), 3)), {
		x: 1,
		y: 0,
		power: 1,
	});
	const result = tick({
		...b,
		shell: { x: WIDTH - 1, y: 120, vx: 910, vy: 0 },
	});
	expect(result.tanks[0]).toEqual(b.tanks[0]);
	expect(result.tanks[0]?.ammo[3]).toBe(0);
	expect(result.notice).toBe("砲弾が場外に出ました");
});
it("遺跡のワープ弾を使っても減らない", () => {
	const b = fire(endMove(chooseWeapon(createBattle("warp"), 3)), {
		x: 1,
		y: 0,
		power: 1,
	});
	expect(b.tanks[0]?.ammo[3]).toBe(Infinity);
});
it.each(["meadow", "sky", "warp"] as const)(
	"%s のワープホールに触れると別の足場に移動する",
	(stage) => {
		let b = createBattle(stage, 42);
		expect(airborne(b)).toBe(false);
		expect(b.items[0]?.kind).toBe("ワープホール");
		for (let i = 0; i < 90 && b.items.length; i++) b = tick(b, -1);
		expect(b.items).toHaveLength(0);
		expect(b.notice).toBe("ワープホールで移動しました");
		expect(airborne(b)).toBe(false);
		expect(b.tanks[0]?.x).not.toBe(356);
	},
);
