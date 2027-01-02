import {
	CELL,
	CLOUD,
	floodStart,
	shipMasts,
	mineLevels,
	mineShafts,
	barrelPowers,
	columns,
	HEIGHT,
	ICE,
	SOIL,
	STEEL,
	WOOD,
	WIDTH,
	TANK,
	TARGET_RADIUS,
	materialAt,
	movingPlatforms,
	solid,
	terrain,
	type Aim,
	type Battle,
	type Point,
	type Tank,
	isAlive,
} from "@game-2d-tank/game-core";

type Ctx = CanvasRenderingContext2D;
export function aimDotCount(power: number) {
	return 1 + Math.max(1, Math.ceil(power * 4));
}

const ink = "#203247";
const colors = [
	"#087bb6",
	"#d84d41",
	"#8b59b1",
	"#228259",
	"#d1731d",
	"#ae4077",
];
export function playerColor(t: Pick<Tank, "team"> | undefined, id: number) {
	return t?.team === "red"
		? "#d84d41"
		: t?.team === "blue"
			? "#087bb6"
			: (colors[id % colors.length] ?? ink);
}
function dot(c: Ctx, x: number, y: number, r: number, color: string) {
	c.beginPath();
	c.arc(x, y, r, 0, Math.PI * 2);
	c.fillStyle = color;
	c.fill();
}
function box(
	c: Ctx,
	x: number,
	y: number,
	w: number,
	h: number,
	r: number,
	color: string,
	line = 0,
) {
	c.beginPath();
	c.roundRect(x, y, w, h, r);
	c.fillStyle = color;
	c.fill();
	if (line) {
		c.strokeStyle = ink;
		c.lineWidth = line;
		c.stroke();
	}
}
function path(c: Ctx, d: string, color: string, line = 0) {
	const p = new Path2D(d);
	c.fillStyle = color;
	c.fill(p);
	if (line) {
		c.strokeStyle = ink;
		c.lineWidth = line;
		c.stroke(p);
	}
}
function shipBackdrop(c: Ctx) {
	c.save();
	const sea = c.createLinearGradient(0, 750, 0, HEIGHT);
	sea.addColorStop(0, "#73dfde");
	sea.addColorStop(1, "#10739e");
	c.fillStyle = sea;
	c.fillRect(0, 750, WIDTH, HEIGHT - 750);
	for (let i = 0; i < 94; i++)
		box(c, (i * 197) % WIDTH, 752 + (i * 59) % 440, 34 + i % 5 * 14, 6, 3, "#e7ffff88");
	// 淡い帆と索具は背景。砲弾が当たる帆桁と船板は格子から描く。
	path(c, "M134 640Q195 868 622 1088H1778Q2205 868 2266 640Z", "#b88363");
	for (const y of [760, 960]) {
		for (let x = y === 760 ? 356 : 620; x < WIDTH - 300; x += 256) {
			if (y === 960 && x > 1840) break;
			dot(c, x, y, 36, "#815347");
			dot(c, x, y, 30, "#ffd381");
			dot(c, x, y, 23, "#43738a");
			dot(c, x - 7, y - 8, 7, "#c8f4fe");
		}
	}
	c.strokeStyle = "#97694b";
	c.lineWidth = 5;
	c.stroke(new Path2D("M150 638L680 286Q926 370 1180 160Q1450 426 1720 324L2250 638"));
	for (const { x, top, width } of shipMasts) {
		c.save();
		c.translate(x, top);
		box(c, -13, -78, 26, 718 - top, 6, "#855139");
		const half = width / 2 - 14;
		const bottom = x === 1180 ? 190 : 610 - top;
		path(c, `M${-half} 20H${half}Q${half + 75} 116 ${half} ${bottom}Q0 ${bottom - 48} ${-half} ${bottom}Q${-half + 58} 116 ${-half} 20Z`, "#fff1ce");
		path(c, `M${-half} 20h42Q${-half + 101} 116 ${-half + 42} ${bottom - 10}L${-half} ${bottom}Q${-half + 58} 116 ${-half} 20Z`, "#e77858");
		if (x === 1180) {
			path(c, "M0 -78V-162Q65 -187 166 -146L134 -116L164 -82Q90 -103 0 -78Z", "#222942");
			dot(c, 72, -130, 25, "#fff7dc");
			box(c, 56, -117, 32, 19, 4, "#fff7dc");
			for (const side of [-1, 1]) dot(c, 72 + side * 11, -129, 7, ink);
			c.strokeStyle = "#b75742";
			c.lineWidth = 11;
			c.stroke(new Path2D("M0 77V147M-24 95H24M-48 116Q0 177 48 116"));
			dot(c, 0, 66, 16, "#b75742");
			dot(c, 0, 66, 6, "#fff1ce");
		} else {
			path(c, "M0 -76L104 -52L0 -25Z", "#e34f48");
		}
		c.restore();
	}
	c.restore();
}

function mineBackdrop(c: Ctx) {
	c.save();
	c.fillStyle = "#50506e";
	c.fillRect(0, 0, WIDTH, HEIGHT);
	for (const { floor, ledges } of mineLevels) {
		for (const [left, right] of ledges) {
			const width = right - left;
			const roof = floor - 88;
			box(c, left + 14, roof, width - 28, 198, 52, "#343851");
			for (let x = left + 60; x < right - 30; x += 90)
				box(c, x, roof + 22, 34, 168, 12, "#404261");
			for (const side of [left + 54, right - 54]) {
				const inward = side < left + width / 2 ? 1 : -1;
				box(c, side - 10, roof, 20, 174, 3, "#81615b");
				c.save();
				c.translate(side, roof + 64);
				c.rotate(inward * Math.PI / 4);
				box(c, -7, -84, 14, 90, 2, "#967265");
				c.restore();
			}
			box(c, left + 30, roof, width - 60, 18, 3, "#a07963");
			const lamp = left + width / 2;
			const glow = c.createRadialGradient(lamp, roof + 52, 4, lamp, roof + 52, 100);
			glow.addColorStop(0, "#ffbb51ad");
			glow.addColorStop(1, "#ffc65400");
			c.fillStyle = glow;
			c.fillRect(lamp - 100, roof - 48, 200, 200);
			box(c, lamp - 2, roof + 16, 4, 24, 2, "#282940");
			box(c, lamp - 10, roof + 36, 20, 26, 5, "#ffe895", 3);
			box(c, lamp - 16, roof + 33, 32, 7, 3, "#433749");
		}
	}
	for (const [x, top, bottom] of mineShafts) {
		if (bottom === HEIGHT) continue;
		for (const dx of [-32, 26]) box(c, x + dx, top, 6, bottom - top, 2, "#977662");
		for (let y = top + 10; y < bottom; y += 30)
			box(c, x - 30, y, 60, 6, 2, "#977662");
	}
	c.restore();
}

function landscape(c: Ctx, b: Battle, original: Uint8Array) {
	const { ground, stage } = b;
	const night = stage === "warp",
		sunset = stage === "sky",
		canyon = stage === "canyon";
	const sky = c.createLinearGradient(0, 0, 0, HEIGHT);
	sky.addColorStop(
		0,
		night ? "#1c2354" : sunset ? "#f18185" : canyon ? "#9ed8ee" : "#6bd2fa",
	);
	sky.addColorStop(
		1,
		night ? "#926ac6" : sunset ? "#fff1ad" : canyon ? "#fbd6aa" : "#fffbce",
	);
	c.fillStyle = sky;
	c.fillRect(0, 0, WIDTH, HEIGHT);
	c.save();
	c.scale(WIDTH / 1200, HEIGHT / 740);
	if (night)
		for (let i = 0; i < 160; i++)
			dot(
				c,
				(i * 257) % 1200,
				(i * i * 19) % 740,
				i % 3 === 0 ? 2 : 1,
				"#fbefff",
			);
	dot(c, 908, 92, 67, "#ffffff44");
	dot(c, 908, 92, 49, "#fff5ae");
	if (night) dot(c, 925, 80, 45, "#302d62");
	if (!night && stage !== "ship")
		for (const [x, y, k] of [
			[55, 92, 1],
			[329, 44, 0.6],
			[728, 135, 0.85],
			[1050, 74, 1.2],
			[484, 152, 0.43],
		] as const) {
			c.save();
			c.translate(x, y);
			c.scale(k, k);
			for (const [a, b, r] of [
				[20, 0, 20],
				[53, -14, 30],
				[90, -6, 24],
				[120, 4, 15],
			] as const)
				dot(c, a, b, r, "#fffdf1");
			box(c, 0, 0, 136, 20, 10, "#fffdf1");
			c.restore();
		}
	if (stage === "meadow") {
		path(
			c,
			"M0 258 Q96 100 177 224 L270 134 Q288 115 304 138 L445 273 L577 189 L752 290 L950 153 L1200 291 V520 H0Z",
			"#88cbd6",
		);
		path(
			c,
			"M235 169 L270 134 Q288 115 304 138 L348 180 L302 165 L288 180 L271 158Z",
			"#ecfcf6",
		);
		path(
			c,
			"M0 233 Q134 156 320 297 Q390 190 571 294 Q682 179 876 276 Q1100 143 1200 219 V520 H0Z",
			"#63b9ac",
		);
		path(
			c,
			"M0 275 Q120 208 310 344 Q487 224 681 338 Q981 214 1200 277 V520 H0Z",
			"#469b89",
		);
		for (let i = 0; i < 65; i++) {
			const x = i * 20,
				y = 290 + 30 * Math.sin(i * 0.25);
			dot(c, x, y, 24 + (i % 5) * 2, "#388b76");
		}
		c.fillStyle = "#78c8c1";
		c.fillRect(0, 380, WIDTH, 140);
		for (let i = 0; i < 40; i++)
			box(c, (i * 113) % WIDTH, 388 + ((i * 37) % 125), 36, 3, 2, "#cef4dc");
		c.fillStyle = "#403557";
		c.fillRect(0, 478, WIDTH, HEIGHT - 478);
		for (let i = 0; i < 42; i++) {
			const x = i * 31;
			path(
				c,
				`M${x} 740 v-${125 + (i % 4) * 14} l18 -36 l25 75 V740Z`,
				"#56466a",
			);
			dot(c, x, 548 + 24 * Math.cos(i * 5), 2, "#ffdb88");
		}
		for (const x of [220, 980]) {
			c.save();
			c.translate(x, 218);
			path(c, "M-18 68L-11 0H11L18 68Z", "#ffedc5", 1);
			path(c, "M-19 0L0 -21L19 0Z", "#e7a685", 1);
			c.rotate(0.38);
			for (let i = 0; i < 4; i++) {
				path(c, "M0 0L-4 -46L8 -48L5 -17Z", "#fffdf0", 1.5);
				c.rotate(Math.PI / 2);
			}
			dot(c, 0, 0, 5, ink);
			c.restore();
		}
	} else if (stage === "ship") {
		c.scale(1200 / WIDTH, 740 / HEIGHT);
		shipBackdrop(c);
	} else if (canyon) {
		path(
			c,
			"M0 290H95L144 212H264L322 321H425L470 368H560L624 228H742L777 302H887L954 188H1062L1114 276H1200V740H0Z",
			"#dca68d",
		);
		path(
			c,
			"M0 363H112L168 282H252L298 340H414L459 438H574L615 368H724L780 425H874L922 303H1050L1104 354H1200V740H0Z",
			"#ebc3a6",
		);
	} else {
		for (let layer = 0; layer < 3; layer++) {
			c.fillStyle = night ? "#21194d66" : "#af52774d";
			c.beginPath();
			c.moveTo(0, HEIGHT);
			for (let i = 0; i <= 30; i++) {
				const x = i * 40,
					y = 360 + layer * 120 + Math.sin(i * 2.2 + layer) * 82;
				c.lineTo(x, y);
				c.lineTo(x + 26, y - 22);
			}
			c.lineTo(1200, 740);
			c.fill();
		}
		if (sunset)
			for (let i = 0; i < 38; i++)
				dot(c, (i * 267) % WIDTH, 700 + Math.sin(i * 3) * 38, 80, "#ffdfb322");
	}
	c.restore();
	if (stage === "mine") mineBackdrop(c);
	c.fillStyle = stage === "mine" ? "#d5ceee33" : night ? "#dcd7fb66" : "#fff7e873";
	c.fillRect(0, 0, WIDTH, HEIGHT);
	for (let x = 0; x < WIDTH; x += CELL) {
		let depth = 0;
		for (let y = 0; y < HEIGHT; y += CELL) {
			const cell = (y / CELL) * columns + x / CELL;
			if (!original[cell]) {
				depth = 0;
				continue;
			}
			const layer = depth;
			depth += CELL;
			const material = ground[cell];
			if (!material) continue;
			if (stage === "mine") {
				const band = Math.floor((y + 9 * Math.sin(x / 42) + 5 * Math.cos(x / 21)) / 20);
				c.fillStyle = layer < 4 ? "#261e38" : layer < 10 ? "#ffcb75"
					: layer < 18 ? "#b56c44" : ["#34283c", "#493448", "#624254"][band % 3] ?? ink;
				c.fillRect(x, y, CELL, CELL);
				continue;
			}
			if (stage === "ship") {
				if (material === CLOUD) {
					const edge = layer < 4 || !solid(original, x, y + 4);
					c.fillStyle = edge ? "#357ba3" : layer < 24 ? "#ffffff" : "#afdef7";
				} else {
					const seam = y % 20 < 2 || (x + Math.floor(y / 20) * 62) % 156 < 4;
					c.fillStyle = layer < 4 ? "#472737" : layer < 10 ? "#ffc25e"
						: seam ? "#623535" : y % 40 < 20 ? "#9f4e32" : "#bd6836";
				}
				c.fillRect(x, y, CELL, CELL);
				continue;
			}
			if (material === WOOD) {
				c.fillStyle =
					layer < 2
						? "#57341f"
						: x % 20 < 2
							? "#774b29"
							: layer < 10
								? "#e9a94e"
								: "#a46632";
				c.fillRect(x, y, CELL, CELL);
				continue;
			}
			if (material === STEEL || material === ICE) {
				c.fillStyle =
					material === STEEL
						? layer < 4
							? "#e1e8ec"
							: (x + y) % 22 < 4
								? "#a4b1c6"
								: "#44546e"
						: layer < 4
							? "#ecfdff"
							: (x + y) % 28 < 6
								? "#d7faff"
								: "#75cce9";
				c.fillRect(x, y, CELL, CELL);
				continue;
			}
			c.fillStyle =
				layer < 2
					? "#284a42"
					: layer < 6
						? "#d6f57e"
						: layer < 14
							? "#8bce4c"
							: layer < 20 + 4 * Math.sin(x * 0.16)
								? "#47934b"
								: layer < 26
									? "#733e34"
									: layer < 65 + 7 * Math.cos(x * 0.05)
										? "#bc7046"
										: "#975338";
			if (night)
				c.fillStyle =
					layer < 6
						? "#a2fcff"
						: layer < 14
							? "#5388ce"
							: layer < 25
								? "#344381"
								: layer < 45
									? "#58549e"
									: "#383763";
			if (sunset)
				c.fillStyle =
					layer < 6
						? "#fff1a3"
						: layer < 16
							? "#ffbd5f"
							: layer < 25
								? "#ad4a58"
								: "#865066";
			if (canyon)
				c.fillStyle =
					layer < 2
						? "#4c3029"
						: layer < 12
							? "#efb673"
							: layer < 26
								? "#9e5d3b"
								: Math.floor((y + 6 * Math.sin(x / 70)) / 24) % 3 === 0
									? "#b87048"
									: "#8f503b";
			c.fillRect(x, y, CELL, CELL);
		}
	}
	if (stage === "mine") {
		for (let i = 0; i < 136; i++) {
			const x = (i * 353) % WIDTH;
			const y = (i * 151) % HEIGHT;
			if (!solid(ground, x, y) || !solid(ground, x, y - 32) || !solid(ground, x + 16, y + 12)) continue;
			c.save();
			c.translate(x, y);
			path(c, "M-6 2L1 -10L8 -4L6 6L-2 9Z", i % 2 ? "#eeb04c" : "#54c9c4", 2);
			dot(c, 13, 6, 4, i % 2 ? "#ffda77" : "#99efea");
			c.restore();
		}
		return;
	}
	if (stage === "ship") return;
	for (let i = 0; i < 300; i++) {
		const x = (i * 317) % WIDTH,
			y = 150 + ((i * 61) % 580);
		if (
			solid(ground, x, y - 33) &&
			solid(ground, x, y) &&
			solid(ground, x + 10, y + 6)
		)
			box(
				c,
				x,
				y,
				5 + (i % 8),
				4 + (i % 4),
				3,
				i % 2 ? "#783a3166" : "#ffd18952",
			);
	}
	for (let x = 8; x < WIDTH; x += 23) {
		let y = 0;
		while (y < HEIGHT && !solid(ground, x, y)) y += CELL;
		if (
			!canyon &&
			y < HEIGHT &&
			materialAt(ground, x, y) === SOIL &&
			!solid(original, x, y - CELL) &&
			materialAt(ground, x + 6, y + 6) === SOIL
		) {
			path(
				c,
				`M${x} ${y} l-4 -7 l6 4 l2 -8 l3 11Z`,
				night ? "#a2fcff" : sunset ? "#f69645" : "#68aa48",
			);
			if (x % 3 === 0) dot(c, x, y - 9, 3, "#ffed95");
		}
	}
}

function tank(
	c: Ctx,
	t: Tank,
	id: number,
	active: boolean,
	own: boolean,
	aim?: Aim,
) {
	c.save();
	c.translate(t.x, t.y);
	c.scale(TANK / 46, TANK / 46);
	const color = playerColor(t, id);
	const light = `color-mix(in srgb, ${color}, white 38%)`;
	if (active) {
		path(c, "M-10 -85 H10 L0 -74Z", "#ffce43", 2.5);
	}
	if (own) path(c, "M-7 -96 L0 -103 L7 -96 L0 -89Z", "#fff", 2);
	box(c, -23, -15, 46, 15, 8, ink);
	for (const x of [-15, -5, 5, 15]) dot(c, x, -7, 4, "#adbfca");
	box(c, -23, -24, 46, 12, 6, color, 3);
	box(c, -17, -35, 34, 16, 6, light, 3);
	c.save();
	c.translate(0, -25);
	c.rotate(
		aim
			? Math.atan2(aim.y, aim.x)
			: (t.turretAngle ?? (id ? Math.PI + 0.44 : -0.44)),
	);
	box(c, 8, -5, 33, 10, 3, color, 3);
	box(c, 34, -7, 10, 14, 3, light, 3);
	if (aim) {
		const count = aimDotCount(aim.power);
		for (let j = 0; j < count; j++) dot(c, 53 + j * 10, 0, 3, "#fff");
	}
	c.restore();
	const face =
		t.character === "strayCat"
			? "#8a91aa"
			: t.character === "fox"
				? "#ef9a37"
				: t.character === "dog"
					? "#ebaa63"
					: "#fff4db";
	if (t.character !== "dog")
		path(c, "M-17 -48 L-17 -67 L-4 -58 H5 L17 -67 L17 -48Z", face, 3);
	box(c, -17, -58, 34, 24, 11, face, 3);
	if (t.character === "dog")
		for (const x of [-20, 12]) box(c, x, -59, 9, 18, 5, "#935443", 3);
	for (const x of [-7, 7]) {
		dot(c, x, -47, 2.3, ink);
		dot(c, x * 1.55, -42, 2.5, "#fa9480");
	}
	dot(c, 0, -43, 2, ink);
	box(c, -15, -36, 30, 5, 2, color, 2);
	dot(c, 0, -19, 3, "#fff");
	c.restore();
}

function playerLabels(
	c: Ctx,
	b: Battle,
	scale: number,
	names: readonly string[],
) {
	c.save();
	c.scale(1 / scale, 1 / scale);
	c.font = '700 12px "Noto Sans JP", system-ui, sans-serif';
	c.textAlign = "center";
	c.textBaseline = "top";
	const maxNameWidth = 96;
	const labels = b.tanks.flatMap((t, id) => {
		if (!isAlive(t)) return [];
		const prefix = t.team === "red" ? "赤 " : t.team === "blue" ? "青 " : "";
		const name = prefix + (names[id] ?? "");
		const halfWidth =
			Math.max(56, Math.min(maxNameWidth, c.measureText(name).width)) / 2 + 4;
		return [
			{
				name,
				hp: t.hp,
				maxHp: t.maxHp,
				halfWidth,
				x: Math.max(
					halfWidth,
					Math.min(WIDTH * scale - halfWidth, t.x * scale),
				),
				y: Math.min(HEIGHT * scale - 24, t.y * scale + 5),
			},
		];
	});
	labels.sort((a, b) => a.y - b.y);
	for (const [index, label] of labels.entries()) {
		const prior = labels.slice(0, index);
		const conflicts = (y: number) =>
			prior.some(
				(other) =>
					Math.abs(other.x - label.x) < other.halfWidth + label.halfWidth &&
					Math.abs(other.y - y) < 24,
			);
		if (!conflicts(label.y)) continue;
		for (let offset = 25; offset <= 25 * labels.length; offset += 25) {
			const free = [label.y + offset, label.y - offset].find(
				(y) => y >= 0 && y <= HEIGHT * scale - 24 && !conflicts(y),
			);
			if (free !== undefined) {
				label.y = free;
				break;
			}
		}
	}
	for (const { name, x, y, hp, maxHp } of labels) {
		c.lineWidth = 3;
		c.strokeStyle = ink;
		c.strokeText(name, x, y, maxNameWidth);
		c.fillStyle = "white";
		c.fillText(name, x, y, maxNameWidth);
		box(c, x - 28, y + 15, 56, 6, 3, ink, 1);
		for (let amount = 25; amount < maxHp; amount += 25) {
			c.fillStyle = "#8295a9";
			c.fillRect(x - 28 + (56 * amount) / maxHp, y + 15, 1, 6);
		}
		const ratio = hp / maxHp;
		const width = 56 * ratio;
		if (width > 0)
			box(
				c,
				x - 28,
				y + 15,
				width,
				6,
				3,
				ratio > 0.5 ? "#75e29e" : ratio > 0.2 ? "#ffd06b" : "#ff7769",
			);
	}
	c.restore();
}

const supplyColumns = { 回復: 0, 燃料: 1, 特殊弾: 2, ワープホール: 3 };

export function renderer(
	canvas: HTMLCanvasElement,
	names: readonly string[],
	sheet: HTMLImageElement,
	seat?: number,
) {
	const c = canvas.getContext("2d");
	if (!c) throw new Error("Canvasを初期化できません");
	// 上段は弾種順、中段は物資と地雷、下段中央は全威力共通の木樽。
	const sprite = (row: number, column: number, x: number, y: number, size: number) => {
		if (!sheet.complete || !sheet.naturalWidth) return false;
		const w = sheet.naturalWidth / 5;
		const h = sheet.naturalHeight / 3;
		c.drawImage(sheet, column * w, row * h, w, h, x - size / 2, y - size / 2, size, size);
		return true;
	};
	c.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
	c.lineJoin = "round";
	const bg = document.createElement("canvas");
	bg.width = canvas.width;
	bg.height = canvas.height;
	const g = bg.getContext("2d");
	if (!g) throw new Error("Canvasを初期化できません");
	g.scale(bg.width / WIDTH, bg.height / HEIGHT);
	let last: Uint8Array | undefined;
	let originalStage: Battle["stage"] | undefined;
	let original: Uint8Array;
	const impactTimes = new Map<number, number>();
	let previousId = 0;
	return (b: Battle, aim?: Aim, trail: Point[] = []) => {
		if (originalStage !== b.stage) {
			original = terrain(b.stage);
			originalStage = b.stage;
			last = undefined;
		}
		if (last !== b.ground) {
			landscape(g, b, original);
			last = b.ground;
		}
		c.drawImage(bg, 0, 0, WIDTH, HEIGHT);
		if (b.stage === "meadow") {
			c.save();
			c.strokeStyle = "#ffc660";
			c.lineWidth = 4;
			c.setLineDash([12, 10]);
			c.beginPath();
			for (const edge of [3, WIDTH - 3]) {
				c.moveTo(edge, 320);
				c.lineTo(edge, HEIGHT);
			}
			c.stroke();
			c.restore();
		}
		for (const platform of movingPlatforms(b.stage, b.platformStep)) {
			const { x, y, width, height } = platform;
			box(c, x, y, width, height, 3, "#697890", 2);
			box(c, x + 2, y + 1, width - 4, 4, 1, "#e1e8ec");
			for (let offset = 12; offset < width - 5; offset += 24)
				dot(c, x + offset, y + 11, 2.5, "#dae4ec");
		}
		if (b.water !== undefined) {
			c.fillStyle = "#2871b98c";
			c.fillRect(0, b.water, WIDTH, HEIGHT - b.water);
		}
		if ((b.rules || b.stage === "ship") && (b.round ?? 0) >= floodStart(b.stage) - 1) {
			const next = Math.max(0, (b.water ?? HEIGHT) - 38);
			c.save();
			c.strokeStyle = "#87e8ff";
			c.lineWidth = 3;
			c.setLineDash([12, 10]);
			c.beginPath();
			c.moveTo(0, next);
			c.lineTo(WIDTH, next);
			c.stroke();
			c.restore();
		}
		if (b.practice) {
			const { target, last } = b.practice;
			dot(c, target.x, target.y, TARGET_RADIUS, ink);
			dot(c, target.x, target.y, TARGET_RADIUS - 3, "#fff4d9");
			dot(c, target.x, target.y, 13, "#d84d41");
			dot(c, target.x, target.y, 5, "#fff4d9");
			if (last && b.phase !== "flight") {
				const { origin, aim, impact } = last;
				c.save();
				c.globalAlpha = 0.65;
				c.strokeStyle = "#203247";
				c.lineWidth = 3;
				c.setLineDash([7, 5]);
				c.beginPath();
				c.moveTo(origin.x, origin.y);
				c.lineTo(origin.x + aim.x * 74, origin.y + aim.y * 74);
				c.stroke();
				if (impact) {
					c.strokeStyle = ink;
					c.beginPath();
					c.arc(impact.x, impact.y, 13, 0, 2 * Math.PI);
					c.stroke();
				}
				c.restore();
			}
		}
		for (const { x, y } of b.barrels) {
			if (!sprite(2, 2, x, y - 20, 44))
				box(c, x - 16, y - 40, 32, 40, 7, "#ad672b", 3);
		}
		for (const item of b.items) {
			const size = item.kind === "ワープホール" ? 54 : 44;
			if (!sprite(1, supplyColumns[item.kind], item.x, item.y - 20, size))
				dot(c, item.x, item.y - 20, 16, "#ffbf47");
		}
		b.tanks.forEach((t, id) => {
			if (isAlive(t))
				tank(
					c,
					t,
					id,
					id === b.active && b.rules?.mode !== "simultaneous",
					id === seat,
					id === b.active ? aim : undefined,
				);
		});
		trail.forEach((p, i) => {
			dot(c, p.x, p.y, 1 + (3 * i) / trail.length, "#ffffffbb");
		});
		for (const shell of b.shells ?? (b.shell ? [b.shell] : [])) {
			const weapon = "weapon" in shell ? Number(shell.weapon) : b.weapon;
			c.save();
			c.translate(shell.x, shell.y);
			c.rotate(Math.atan2(shell.vy, shell.vx) + Math.PI / 4);
			if (!sprite(0, weapon, 0, 0, 24)) dot(c, 0, 0, 7, ink);
			c.restore();
		}
		const now = performance.now();
		const latestId = b.events?.at(-1)?.id ?? 0;
		if (latestId < previousId) impactTimes.clear();
		for (const event of b.events ?? []) {
			if (event.kind !== "impact") continue;
			if (event.id > previousId || !impactTimes.has(event.id))
				impactTimes.set(event.id, now);
			const progress = (now - (impactTimes.get(event.id) ?? now)) / 530;
			if (progress >= 1) continue;
			const { x, y } = event.point;
			c.save();
			c.globalAlpha = 1 - progress;
			if (event.effect === "warp") {
				c.strokeStyle = "#be78ff";
				c.lineWidth = 7;
				c.beginPath();
				c.arc(x, y, 14 + 48 * progress, 0, 2 * Math.PI);
				c.stroke();
			} else {
				c.translate(x, y);
				const size = (0.75 + progress) * (event.barrel ? barrelPowers[event.barrel].radius : 1);
				c.scale(size, size);
				path(
					c,
					"M-53 0 L-26 -14 L-39 -47 L-8 -27 L8 -64 L17 -29 L52 -44 L36 -10 L63 9 L31 14 L27 42 L6 25 L-19 45 L-20 18Z",
					"#ff932d",
					3,
				);
				dot(c, 0, 0, 26, "#ffe333");
				dot(c, 0, 0, 16, "#fff");
			}
			c.restore();
		}
		previousId = latestId;
		for (const id of impactTimes.keys())
			if (!b.events?.some((event) => event.id === id)) impactTimes.delete(id);
		playerLabels(c, b, canvas.clientWidth / WIDTH || 1, names);
	};
}
