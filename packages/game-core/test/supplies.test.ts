import { expect, it } from "vitest";
import {
	CELL,
	columns,
	createOnlineBattle,
	skip,
	SOIL,
	type Battle,
} from "../src/index.js";

// 手番開始時の風更新に続く抽選が、それぞれ0〜5枠目を引く初期値。
const seedsBySlot = [8, 0, 1, 3, 5, 7];

function beforeRound(
	count: number,
	seed: number,
	round = 2,
	rules: NonNullable<Battle["rules"]> = { mode: "sequential", format: "solo" },
) {
	const battle = createOnlineBattle(
		"meadow",
		1,
		Array.from({ length: count }, (_, seat) => ({
			character: "cat",
			team: rules.format === "team" ? (seat % 2 ? "blue" : "red") : undefined,
		})),
		rules,
	);
	return { ...battle, active: count - 1, round: round - 1, seed };
}

it("初期配置は補充設定に依存せず、補充した樽だけが物資の上限に含まれる", () => {
	const before = beforeRound(6, 1, 2, {mode:"simultaneous", format:"solo"});
	const powers = new Set<string>();
	for (let seed = 0; seed < 100; seed++) {
		const off = skip({ ...before, seed });
		expect(off.barrels).toEqual(before.barrels);
		const on = skip({ ...before, seed, barrelSupplies:true });
		const barrel = on.barrels.find(p => p.supply);
		if (barrel) powers.add(barrel.power);
	}
	expect(powers).toEqual(new Set(["weak", "normal", "strong"]));
	const full = skip({ ...before, barrelSupplies:true, barrels: [120, 320, 520].map(x => ({x, y:300, power:"weak", supply:true})) });
	expect(full.items).toHaveLength(0);
	expect(full.barrels).toHaveLength(3);
});

it.each([2, 3, 4, 5, 6])(
	"%i人なら各手番に1枠ずつ補充の抽選枠がある",
	(count) => {
		const previous = beforeRound(count, 0);
		for (const [slot, seed] of seedsBySlot.entries()) {
			let battle: Battle = { ...previous, seed };
			const supplied: number[] = [];
			for (let i = 0; i < count; i++) {
				battle = skip(battle);
				expect(battle.round).toBe(2);
				if (battle.items.length) {
					expect(battle.items).toHaveLength(1);
					supplied.push(battle.active);
					battle = { ...battle, items: [] };
				}
			}
			expect(supplied).toEqual(slot < count ? [slot] : []);
		}
	},
);

it("奇数ラウンドでも後攻の手番まで補充を待つ", () => {
	const first = skip(beforeRound(2, 0, 3));
	expect(first).toMatchObject({ round: 3, active: 0, items: [] });
	const second = skip(first);
	expect(second).toMatchObject({ round: 3, active: 1 });
	expect(second.items).toHaveLength(1);
});

it("同時制のチーム戦では生存戦車数で抽選し、補充はラウンド開始時に行う", () => {
	const rules = { mode: "simultaneous", format: "team" } as const;
	const before = beforeRound(4, 1, 2, rules);
	before.tanks = before.tanks.map((tank, seat) =>
		seat === 3 ? { ...tank, hp: 0 } : tank,
	);
	expect(skip(before).items).toHaveLength(1);
	expect(skip({ ...before, seed: 3 }).items).toHaveLength(0);
});

it("選ばれた戦車が手番前に脱落しても、次の手番で補充し直さない", () => {
	const first = skip(beforeRound(3, 0));
	expect(first.items).toHaveLength(0);
	const tanks = first.tanks.map((tank, seat) =>
		seat === 1 ? { ...tank, hp: 0 } : tank,
	);
	const next = skip({ ...first, tanks });
	expect(next).toMatchObject({ round: 2, active: 2, items: [] });
});

it("選ばれた手番で上限に達していた場合、同じラウンドには補充しない", () => {
	const before = beforeRound(3, 8);
	before.items = [120, 144, 168].map((x) => ({ x, y: 300, kind: "回復" }));
	const first = skip(before);
	expect(first.items).toEqual(before.items);
	const next = skip({ ...first, items: [] });
	expect(next).toMatchObject({ round: 2, active: 1, items: [] });
});

it("候補地点がない場合も、選ばれたラウンドの補充を使い切る", () => {
	const before = beforeRound(3, 8);
	const ground = new Uint8Array(before.ground.length);
	for (const tank of before.tanks)
		ground[Math.floor(tank.y / CELL) * columns + Math.floor(tank.x / CELL)] =
			SOIL;
	const first = skip({ ...before, ground });
	expect(first).toMatchObject({ round: 2, active: 0, items: [] });
	expect(skip({ ...first, ground: before.ground }).items).toHaveLength(0);
});
