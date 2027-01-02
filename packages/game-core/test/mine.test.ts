import { expect, test } from "vitest";
import { createBattle, createOnlineBattle, createPractice, skip, SOIL, solid } from "../src/index.js";

test("炭鉱は約7割が土で、2人対戦では一巡ごとに樽を1個補充する", () => {
	const b = createBattle("mine");
	expect(b.ground.filter((cell) => cell === SOIL).length / b.ground.length)
		.toBeCloseTo(0.7, 1);
	expect(b.tanks.map((t) => t.ammo[4])).toEqual([3, 4]);
	expect(b.barrels).toHaveLength(4);
	const second = skip(b);
	expect(second.barrels).toHaveLength(4);
	expect(skip(second).barrels).toHaveLength(5);
});

test("炭鉱では手番の更新でも風が左右3段階を超えない", () => {
	const b = createBattle("mine");
	for (const wind of [-3, 3]) {
		for (let seed = 1; seed <= 20; seed++) {
			const next = skip({ ...b, wind, seed });
			expect(next.turn).toBe(b.turn + 1);
			expect(Math.abs(next.wind)).toBeLessThanOrEqual(3);
		}
	}
	expect(createPractice("mine", 4).wind).toBe(0);
	expect(createPractice("meadow", 4).wind).toBe(4);
});

test("炭鉱ではイヌだけ掘削弾4発で開始し、後半も水位は上がらない", () => {
	const b = createOnlineBattle("mine", 23, [
		{ character: "cat" }, { character: "dog" },
		{ character: "fox" }, { character: "strayCat" },
	], { mode: "simultaneous", format: "solo" });
	expect(b.tanks.map((t) => t.ammo[4])).toEqual([3, 4, 3, 3]);
	const next = skip({ ...b, round: 12 });
	expect(next.round).toBe(13);
	expect(next.water).toBeUndefined();
	expect([5, 6]).toContain(next.barrels.length);
	expect(next.barrels.every((p) => solid(next.ground, p.x, p.y))).toBe(true);
});
