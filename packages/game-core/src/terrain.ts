export const WIDTH = 2400,
	HEIGHT = 1200,
	CELL = 2,
	TANK = 44;
export const START_X = [396, 1284] as const;
export const columns = WIDTH / CELL;
export const SOIL = 1,
	ICE = 2,
	STEEL = 3,
	WOOD = 4,
	CLOUD = 5;
export const canyonBridge = {
	left: 1060,
	right: 1220,
	top: 420,
	bottom: 438,
} as const;
export const woodenBridges = {
	meadow: [
		{ left: 1148, right: 1232, top: 400, bottom: 418 },
		{ left: 1960, right: 2090, top: 400, bottom: 418 },
	],
	canyon: [
		canyonBridge,
		{ left: 1780, right: 1888, top: 210, bottom: 228 },
		{ left: 682, right: 782, top: 448, bottom: 466 },
		{ left: 1770, right: 1880, top: 490, bottom: 508 },
		{ left: 540, right: 660, top: 1040, bottom: 1058 },
		{ left: 1530, right: 1650, top: 1052, bottom: 1070 },
	],
	sky: [],
	warp: [],
	ship: [],
	mine: [],
};
export type Point = { x: number; y: number };
type PointPair = readonly [x: number, y: number];
export const maps = {
	meadow: { name: "1. 風車の草原", start: 400 },
	sky: { name: "2. 夕焼け群島", start: 298 },
	warp: { name: "3. 星降る遺跡（ワープ弾∞）", start: 512 },
	canyon: { name: "4. 木橋の渓谷", start: 420 },
	ship: { name: "5. 沈みゆく海賊船（ワープ弾 ×3）", start: 640 },
	mine: { name: "6. モグラの炭鉱", start: 308 },
};
export type Stage = keyof typeof maps;

// 岩盤から水平な坑道と縦穴を掘り抜く。隣の坑道との薄い隔壁は掘削弾で開通できる。
export const mineLevels = [
	{ floor: 308, ledges: [[128, 756], [822, 1540], [1620, 2120]] },
	{ floor: 578, ledges: [[284, 1016], [1096, 1720], [1790, 2320]] },
	{ floor: 844, ledges: [[90, 636], [704, 1420], [1500, 2070]] },
	{ floor: 1106, ledges: [[238, 818], [892, 1284], [1356, 2250]] },
] as const;

export const mineShafts = [
	[590, 308, 578], [1420, 308, 578], [1940, 308, 578],
	[414, 578, 844], [938, 578, 844], [1602, 578, 844],
	[542, 844, 1106], [1160, 844, 1106], [1850, 844, 1106],
	[730, 1106, HEIGHT], [1662, 1106, HEIGHT],
] as const;

export function floodStart(stage: Stage) {
	if (stage === "mine") return Infinity;
	return stage === "ship" ? 5 : 10;
}

export const shipMasts = [
	{ x: 680, top: 356, width: 330 },
	{ x: 1180, top: 226, width: 384 },
	{ x: 1720, top: 390, width: 294 },
];

export function materialAt(g: Uint8Array, x: number, y: number) {
	if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return 0;
	return g[Math.floor(y / CELL) * columns + Math.floor(x / CELL)] ?? 0;
}

export function solid(g: Uint8Array, x: number, y: number) {
	return materialAt(g, x, y) !== 0;
}

export function movingPlatforms(stage: Stage, step = 0) {
	if (stage !== "sky" && stage !== "warp") return [];
	const offset = Math.round(92 * Math.sin((step * Math.PI) / 480));
	if (stage === "sky") {
		const slide = Math.round(offset * 0.6);
		return [
			{ x: 1918 + slide, y: 505, width: 158, height: 18 },
			{ x: 586 - slide, y: 544, width: 154, height: 18 },
		];
	}
	return [{ x: 1810, y: 634 + offset, width: 108, height: 18 }];
}

export function terrain(stage: Stage) {
	const g = new Uint8Array((columns * HEIGHT) / CELL);
	function fill(x: number, top: number, bottom: number, material = SOIL) {
		for (
			let row = Math.round(top / CELL);
			row < Math.min(bottom, HEIGHT) / CELL;
			row++
		)
			g[row * columns + x / CELL] = material;
	}
	function block(
		left: number,
		top: number,
		width: number,
		height: number,
		material: number,
	) {
		for (let x = left; x < left + width; x += CELL)
			fill(x, top, top + height, material);
	}
	// 中心、足場の高さ、幅、厚み。底面は中央ほど厚くする。
	function island(center: number, y: number, width: number, depth: number) {
		const left = Math.ceil((center - width / 2) / CELL) * CELL;
		for (
			let x = Math.max(0, left);
			x < Math.min(WIDTH, center + width / 2);
			x += CELL
		) {
			const d = ((x - center) * 2) / width;
			fill(
				x,
				y + 10 * d * d,
				y + 20 + depth * (1 - d * d) + 4 * Math.cos(x / 10),
			);
		}
	}
	function ridge(
		[first, ...rest]: readonly [PointPair, ...PointPair[]],
		depth?: number,
	) {
		let [left, start] = first;
		const lastX = rest.at(-1)?.[0] ?? left;
		for (const [right, end] of rest) {
			for (let x = left; x < right; x += CELL) {
				const top = start + ((end - start) * (x - left)) / (right - left);
				const edge = Math.min(x - first[0], lastX - x);
				fill(
					x,
					top,
					depth === undefined
						? HEIGHT
						: top + Math.min(depth, 20 + edge * 0.38),
				);
			}
			[left, start] = [right, end];
		}
	}
	if (stage === "meadow") {
		for (let x = 130; x < 2220; x += CELL) {
			if (
				woodenBridges.meadow.some(({ left, right }) => x >= left && x < right)
			)
				continue;
			const edge = Math.min(x - 130, 2220 - x);
			const ramp = Math.max(
				0,
				Math.min((x - 560) * 0.18, 38, (1130 - x) * 0.18),
			);
			const hill = Math.max(
				0,
				Math.min(
					(x - 1640) * 1.05,
					154 - Math.abs(x - 1790) * 0.64,
					(1930 - x) * 1.1,
				),
			);
			const dip = Math.max(0, Math.min((x - 1300) * 0.4, (1570 - x) * 0.31));
			const top = 400 - ramp - hill + dip + Math.max(0, 120 - edge) * 0.22;
			fill(x, top, Math.min(550, top + 32 + edge * 0.42 + ramp + hill));
		}
		ridge([
			[0, 1054],
			[172, 994],
			[316, 942],
			[528, 1022],
			[732, 1120],
			[956, 1048],
			[1148, 982],
			[1292, 1018],
			[1456, 1102],
			[1644, 1072],
			[1870, 972],
			[2098, 1076],
			[2260, 1114],
			[WIDTH, 1054],
		]);
		ridge(
			[
				[0, 118],
				[74, 110],
				[142, 104],
				[240, 118],
				[300, 138],
			],
			58,
		);
		ridge(
			[
				[410, 160],
				[488, 148],
				[620, 128],
				[720, 136],
				[804, 156],
			],
			62,
		);
		ridge(
			[
				[1530, 142],
				[1634, 114],
				[1760, 102],
				[1834, 110],
				[1910, 130],
			],
			70,
		);
		island(442, 748, 310, 60);
		island(1380, 776, 256, 46);
		island(2010, 696, 228, 56);
	} else if (stage === "sky") {
		for (const x of START_X) island(x, 298, 264, 56);
		for (const x of [148, 710, 1010, 1516]) island(x, 138, 152, 39);
		ridge(
			[
				[664, 380],
				[730, 380],
				[854, 354],
				[964, 370],
				[1016, 390],
			],
			74,
		);
		island(188, 528, 260, 56);
		island(474, 796, 330, 54);
		island(1190, 584, 368, 66);
		island(1546, 708, 214, 56);
		island(824, 698, 158, 52);
		island(1780, 180, 202, 46);
		ridge(
			[
				[1996, 328],
				[2080, 328],
				[2240, 308],
				[2376, 340],
			],
			66,
		);
		island(1710, 508, 148, 38);
		island(2240, 510, 202, 54);
		island(1935, 844, 224, 52);
		island(2180, 974, 326, 52);
		island(196, 984, 226, 43);
		island(976, 966, 286, 58);
		island(1474, 1006, 210, 47);
		block(0, HEIGHT - 36, WIDTH, 36, SOIL);
	} else if (stage === "warp") {
		island(384, 512, 188, 66);
		island(1284, 512, 160, 56);
		const islands: readonly (readonly [number, number, number])[] = [
			[64, 340, 160],
			[278, 222, 106],
			[430, 156, 134],
			[596, 246, 118],
			[736, 146, 108],
			[1000, 208, 126],
			[1174, 154, 112],
			[1390, 246, 124],
			[1560, 332, 124],
			[1706, 232, 116],
			[1878, 152, 126],
			[2102, 270, 132],
			[2348, 194, 142],
			[106, 594, 164],
			[592, 668, 122],
			[718, 532, 108],
			[1016, 438, 118],
			[1480, 576, 126],
			[1674, 510, 140],
			[2330, 692, 146],
			[232, 834, 172],
			[706, 874, 148],
			[1000, 950, 138],
			[1428, 872, 160],
			[1718, 860, 154],
			[2110, 910, 164],
			[106, 1124, 150],
			[566, 1090, 146],
			[1164, 1128, 158],
			[1578, 1104, 146],
			[1936, 1064, 114],
			[2344, 1122, 160],
		];
		for (const [x, y, width] of islands) island(x, y, width, width / 4);
		ridge(
			[
				[782, 380],
				[828, 362],
				[884, 368],
				[936, 406],
			],
			92,
		);
		ridge(
			[
				[812, 646],
				[850, 616],
				[918, 606],
				[966, 634],
			],
			100,
		);
		ridge(
			[
				[1986, 656],
				[2020, 632],
				[2078, 638],
				[2116, 654],
			],
			78,
		);
		ridge(
			[
				[2024, 510],
				[2092, 484],
				[2174, 520],
				[2250, 510],
			],
			62,
		);
		block(1120, 680, 20, 128, STEEL);
		block(1580, 418, 22, 120, STEEL);
	} else if (stage === "canyon") {
		ridge(
			[
				[294, 212],
				[382, 184],
				[486, 160],
				[576, 184],
				[650, 210],
			],
			64,
		);
		ridge(
			[
				[1572, 228],
				[1646, 192],
				[1720, 210],
				[1780, 210],
			],
			62,
		);
		ridge(
			[
				[1888, 210],
				[1948, 210],
				[2072, 180],
				[2180, 226],
			],
			68,
		);
		ridge(
			[
				[0, 468],
				[134, 446],
				[262, 400],
				[368, 420],
				[490, 420],
				[628, 448],
				[682, 448],
			],
			124,
		);
		ridge(
			[
				[782, 448],
				[836, 448],
				[886, 386],
				[1000, 420],
				[1060, 420],
			],
			124,
		);
		ridge(
			[
				[1220, 420],
				[1320, 420],
				[1450, 452],
				[1590, 470],
				[1700, 490],
				[1770, 490],
			],
			106,
		);
		ridge(
			[
				[1880, 490],
				[1950, 490],
				[2128, 440],
				[2240, 424],
				[WIDTH, 470],
			],
			102,
		);
		ridge([
			[0, 1076],
			[184, 1030],
			[362, 964],
			[502, 1040],
			[540, 1040],
		]);
		ridge([
			[660, 1040],
			[706, 1040],
			[782, 1092],
			[964, 1078],
			[1180, 1020],
			[1368, 994],
			[1500, 1052],
			[1530, 1052],
		]);
		block(540, HEIGHT - 34, 120, 34, SOIL);
		block(1530, HEIGHT - 34, 120, 34, SOIL);
		ridge([
			[1650, 1052],
			[1770, 1052],
			[1940, 1100],
			[2092, 1052],
			[2240, 1006],
			[WIDTH, 1038],
		]);
		island(516, 762, 166, 42);
		island(1196, 746, 160, 46);
		island(1812, 810, 174, 42);
	} else if (stage === "mine") {
		g.fill(SOIL);
		for (const { floor, ledges } of mineLevels) {
			for (const [left, right] of ledges) {
				for (let x = left; x < right; x += CELL) {
					const edge = Math.min(x - left, right - x);
					const arch = Math.max(0, 50 - edge) * 0.8;
					const roof = floor - 102 + arch + 9 * Math.sin(x / 41) + 4 * Math.cos(x / 14);
					fill(x, roof, floor, 0);
				}
			}
		}
		for (const [center, top, bottom] of mineShafts)
			block(center - 44, top, 88, bottom - top, 0);
	} else if (stage === "ship") {
		// 舷側を船底に向けて絞り、各階の開口部をずらす。
		for (let y = 640; y < 1090; y += CELL) {
			const left = 120 + Math.round(265 * ((y - 640) / 450) ** 1.8) * CELL;
			const right = WIDTH - left;
			for (const edge of [left, right - 52])
				for (let x = edge; x < edge + 52; x += CELL)
					fill(x, y, y + CELL);
		}
		block(582, 1060, 1236, 52, SOIL);
		block(120, 640, 610, 40, SOIL);
		block(836, 640, 712, 40, SOIL);
		block(1660, 640, 620, 40, SOIL);
		block(208, 844, 844, 34, SOIL);
		block(1170, 844, 1022, 34, SOIL);
		block(182, 518, 324, 38, SOIL);
		block(1880, 546, 292, 38, SOIL);
		block(1036, 446, 300, 26, SOIL);
		for (const { x, top, width } of shipMasts)
			block(x - width / 2, top, width, 26, SOIL);
		for (const [cx, top] of [
			[184, 240], [498, 120], [870, 194], [1510, 108], [1940, 212], [2228, 346],
		] as const) {
			for (let x = cx - 80; x < cx + 80; x += CELL) {
				const dx = Math.abs(x - cx);
				const crown = Math.min(
					46 - Math.sqrt(Math.max(0, 46 ** 2 - dx ** 2)),
					38 - Math.sqrt(Math.max(0, 28 ** 2 - (dx - 52) ** 2)),
				);
				const base = 48 + 6 * Math.cos(dx / 9) - dx * 0.14;
				fill(x, top + crown, top + base, CLOUD);
			}
		}
	}
	for (const { left, right, top, bottom } of woodenBridges[stage])
		block(left, top, right - left, bottom - top, WOOD);
	return g;
}

// 初期配置・物資・ワープホールの候補には、戦車が接地できる場所を使う。
export function landable(g: Uint8Array, x: number, y: number) {
	if (x < TANK / 2 || x > WIDTH - TANK / 2 || !solid(g, x, y)) return false;
	for (let dx = -20; dx <= 20; dx += CELL) {
		if (!solid(g, x + dx, y + 12)) return false;
		for (let dy = 12; dy <= 68; dy += CELL)
			if (solid(g, x + dx, y - dy)) return false;
	}
	return true;
}

export function landingSites(g: Uint8Array) {
	const sites: Point[] = [];
	for (let x = 36; x < WIDTH - 32; x += 24) {
		for (let y = 80; y < HEIGHT; y += CELL) {
			if (solid(g, x, y) && !solid(g, x, y - CELL) && landable(g, x, y))
				sites.push({ x, y });
		}
	}
	return sites;
}
