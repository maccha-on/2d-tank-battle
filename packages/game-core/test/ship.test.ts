import { expect, it } from "vitest";
import {
	airborne,
	CLOUD,
	createBattle,
	createOnlineBattle,
	HEIGHT,
	landingSites,
	materialAt,
	skip,
	solid,
	tick,
} from "../src/index.js";

it("海賊船の甲板と雲に着地でき、雲は砲撃で削れる", () => {
	const b = createBattle("ship");
	expect(airborne(b)).toBe(false);
	const clouds = landingSites(b.ground).filter(
		(p) => materialAt(b.ground, p.x, p.y) === CLOUD,
	);
	const cloud = clouds[0];
	if (!cloud) throw new Error("雲に着地できません");
	const after = tick({
		...b,
		phase: "flight",
		shell: { x: cloud.x, y: cloud.y - 1, vx: 0, vy: 240 },
	});
	expect(solid(after.ground, cloud.x, cloud.y)).toBe(false);
});

it("海賊船では全員がワープ弾3発で開始し、第5ラウンドから浸水する", () => {
	const local = createBattle("ship");
	const online = createOnlineBattle(
		"ship", 23, [{ character: "fox" }, { character: "dog" }],
		{ mode: "simultaneous", format: "solo" },
	);
	for (const b of [local, online]) {
		expect(b.tanks.map((tank) => tank.ammo[3])).toEqual([3, 3]);
		expect(skip({ ...b, active: 1, round: 3 }).water).toBeUndefined();
		expect(skip({ ...b, active: 1, round: 4 }).water).toBe(HEIGHT - 38);
	}
	expect(createBattle("meadow").tanks[0]?.ammo[3]).toBe(1);
	expect(createBattle("warp").tanks[0]?.ammo[3]).toBe(Infinity);
});
