import { expect, it } from "vitest";
import {
	airborne,
	aimFromDrag,
	CELL,
	columns,
	createBattle,
	endMove,
	fire,
	fuelLeft,
	movementRange,
	skip,
	solid,
	STEEL,
	TANK,
	tick,
} from "../src/index.js";

it("左右の戦車が緩い坂を進み、補給された燃料分で止まる", () => {
	for (const dir of [1, -1] as const) {
		const start = dir === 1 ? createBattle() : skip(createBattle());
		let b = start;
		for (let n = 0; n < 400; n++) b = tick(b, dir);
		expect(b.tanks[b.active]?.x).toBe(
			Number(start.tanks[b.active]?.x) + dir * movementRange(start.fuel) * TANK,
		);
		expect(fuelLeft(b)).toBe(0);
		expect(airborne(b)).toBe(false);
		expect(start.travel).toBe(0);
	}
});

it("風車の草原の緩い坂は登れ、小山の急斜面では止まる", () => {
	const initial = createBattle();
	function driveFrom(x: number) {
		let battle = {
			...initial,
			tanks: initial.tanks.map((tank, i) => (i === 0 ? { ...tank, x } : tank)),
		};
		for (let i = 0; i < 150; i++) battle = tick(battle, 1);
		return battle.tanks[0];
	}
	expect(driveFrom(520)?.y).toBeLessThan(395);
	const blocked = driveFrom(1600);
	expect(blocked?.x).toBeGreaterThan(1600);
	expect(blocked?.x).toBeLessThan(1650);
	expect(blocked?.y).toBeGreaterThanOrEqual(396);
});

it.each([1, -1] as const)("小さな坂を方向 %i から登れて鉄壁で止まる", (dir) => {
	let battle = createBattle();
	const start = 396;
	const ground = battle.ground.slice();
	for (let x = start - 120; x <= start + 120; x += CELL) {
		const distance = (x - start) * dir;
		const rise = Math.min(24, Math.max(0, distance - 20) * 0.6);
		const surface = Math.round((400 - rise) / CELL);
		for (let row = 320 / CELL; row < 460 / CELL; row++)
			ground[row * columns + x / CELL] = row >= surface ? 1 : 0;
		if (distance >= 80 && distance < 100) {
			for (let row = 320 / CELL; row < surface; row++)
				ground[row * columns + x / CELL] = STEEL;
		}
	}
	battle = { ...battle, ground, items: [] };
	for (let i = 0; i < 100; i++) battle = tick(battle, dir);
	const tank = battle.tanks[0];
	expect(tank?.y).toBe(376);
	expect(((tank?.x ?? start) - start) * dir).toBeGreaterThan(60);
	expect(((tank?.x ?? start) - start) * dir).toBeLessThan(80);
});

it("クリックでは撃たず、逆方向への引きで初速を上限まで上げる", () => {
	const start = { x: 100, y: 200 };
	expect(aimFromDrag(start, start)).toBeUndefined();
	expect(aimFromDrag(start, { x: -50, y: 200 })?.power).toBe(0.5);
	expect(aimFromDrag(start, { x: -200, y: 200 })?.power).toBe(1);
	expect(aimFromDrag(start, { x: -200, y: 600 })).toEqual({
		x: 0.6,
		y: -0.8,
		power: 1,
	});
	const b = endMove(createBattle());
	expect(tick(b, 1)).toBe(b);
	expect(fire(b, { x: 0, y: 1, power: 2 })).toBe(b);
});

it("足元を撃つと穴ができ、落下してから次の手番になる", () => {
	const initial = createBattle();
	let b = fire(endMove(initial), { x: 0, y: 1, power: 1 });
	for (let i = 0; i < 20 && b.shell; i++) b = tick(b);
	expect(airborne(b)).toBe(true);
	expect(solid(initial.ground, 396, 400)).toBe(true);
	expect(solid(b.ground, 396, 400)).toBe(false);
	expect(solid(b.ground, 396, 460)).toBe(true);
	expect(skip(b)).toBe(b);
	for (let i = 0; i < 150; i++) b = tick(b);
	expect(b.tanks[0]?.y).toBeGreaterThan(440);
	expect(b.active).toBe(1);
	expect(b.tanks[0]?.turretAngle).toBe(Math.PI / 2);
	expect(b.phase).toBe("move");
});

it("上向きに撃った弾は重力で下降し、場外なら地形は不変", () => {
	const b = endMove(createBattle());
	let shot = fire(b, { x: 0, y: -1, power: 0.4 });
	expect(shot.shell?.vy).toBeLessThan(0);
	for (let i = 0; i < 90; i++) shot = tick(shot);
	expect(shot.shell?.vy).toBeGreaterThan(0);
	let miss = fire(b, { x: -1, y: 0, power: 1 });
	for (let i = 0; i < 100; i++) miss = tick(miss);
	expect(miss.shell).toBeUndefined();
	expect(miss.ground).toBe(b.ground);
});

it("谷に進むと場外に落下する", () => {
	let b = createBattle("warp");
	for (let i = 0; i < 300; i++) b = tick(b, 1);
	expect(b.phase).toBe("out");
});
