import { expect, it } from "vitest";
import {
	airborne,
	canyonBridge,
	createBattle,
	landingSites,
	materialAt,
	solid,
	tick,
	WOOD,
	woodenBridges,
} from "../src/index.js";

it("木橋の渓谷は初期位置から遊べ、木橋を燃料の範囲で渡れる", () => {
	let b = createBattle("canyon");
	expect(airborne(b)).toBe(false);
	expect(landingSites(b.ground).length).toBeGreaterThanOrEqual(6);
	const player = b.tanks[0];
	if (!player) throw new Error("戦車がありません");
	b.tanks[0] = { ...player, x: canyonBridge.left - 30 };
	for (let i = 0; i < 215; i++) b = tick(b, 1);
	expect(b.tanks[0]?.x).toBeGreaterThan(canyonBridge.right);
	expect(airborne(b)).toBe(false);
});

it("木橋に着弾すると全体が崩れ、下段の通路は残る", () => {
	const b = createBattle("canyon");
	const { left, right, top } = canyonBridge;
	const center = (left + right) / 2;
	expect(materialAt(b.ground, center, top)).toBe(WOOD);
	const hit = tick({
		...b,
		phase: "flight",
		shell: { x: center, y: top - 1, vx: 0, vy: 200 },
	});
	expect(hit.phase).toBe("settle");
	expect(solid(hit.ground, left, top)).toBe(false);
	expect(solid(hit.ground, right - 2, top)).toBe(false);
	expect(solid(hit.ground, left - 50, top)).toBe(true);
	expect(solid(hit.ground, right + 50, top)).toBe(true);
	expect(solid(hit.ground, center, 1140)).toBe(true);
	expect(materialAt(b.ground, center, top)).toBe(WOOD);
});

it.each(["meadow", "canyon"] as const)(
	"%s で着弾した橋だけが崩れる",
	(stage) => {
		const b = createBattle(stage);
		const [other, bridge] = woodenBridges[stage];
		const hit = tick({
			...b,
			phase: "flight",
			shell: {
				x: (bridge.left + bridge.right) / 2,
				y: bridge.top - 1,
				vx: 0,
				vy: 200,
			},
		});
		expect(materialAt(hit.ground, bridge.left, bridge.top)).toBe(0);
		expect(materialAt(hit.ground, bridge.right - 2, bridge.top)).toBe(0);
		expect(materialAt(hit.ground, other.left, other.top)).toBe(WOOD);
	},
);
