import "@fontsource/noto-sans-jp/700.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
	aimFromDrag,
	cancelAim,
	chooseWeapon,
	maps,
	weapons,
	type Stage,
	airborne,
	createBattle,
	endMove,
	fire,
	fuelLeft,
	HEIGHT,
	MAX_WIND_LEVEL,
	maxWindLevel,
	skip,
	STEP,
	tick,
	WIDTH,
	type Aim,
	type Action,
	type BattleFrame,
	type Point,
	type Result,
	type EliminationReason,
	type PrivatePreview,
	isAlive,
} from "@game-2d-tank/game-core";
import { playerColor, renderer } from "./draw";
import { OnlineLobby, unpackFrame, type MatchConnection } from "./online";
import "./style.css";

const itemSheet = new Image();
itemSheet.src = "/battle-items.png";

const names = ["ネコ", "イヌ"];
const stages = Object.keys(maps) as Stage[];
const eliminationLabels: Record<EliminationReason, string> = {
	knockout: "HP 0",
	fall: "場外落下",
	water: "水没",
	forfeit: "ギブアップ",
	disconnect: "切断",
	inactive: "無操作",
};
function fresh(stage: Stage = "meadow") {
	return createBattle(stage, Math.floor(Math.random() * 2 ** 32));
}

function useBattle(online?: MatchConnection) {
	const canvas = useRef<HTMLCanvasElement>(null);
	const [battle, setBattle] = useState(() =>
		online ? unpackFrame(online.latest) : fresh(),
	);
	const [result, setResult] = useState<Result | undefined>(
		online?.latest.result,
	);
	const [seconds, setSeconds] = useState<number>();
	const [frameInfo, setFrameInfo] = useState<BattleFrame | undefined>(
		online?.latest,
	);
	const [locked, setLocked] = useState(false);
	const [aim, setAim] = useState<Aim>();
	const [sound, setSound] = useState(true);
	const [inputError, setInputError] = useState("");
	const [localWins, setLocalWins] = useState([0, 0]);
	const audio = useRef<Record<string, HTMLAudioElement>>({});
	const enabled = useRef(true);
	const actions = useRef({
		reset: (_stage?: Stage) => {},
		setBarrelSupplies: (_enabled: boolean) => {},
		select: (_id: number) => {},
		skip: () => {},
		mine: () => {},
		cancelBooking: () => {},
	});
	useEffect(() => {
		const el = canvas.current;
		if (!el) return;
		const playerNames =
			online?.initial.players.map((player) => player.name) ?? names;
		const seat = online?.initial.players.findIndex(
			(player) => player.id === online.playerId,
		);
		const draw = renderer(el, playerNames, itemSheet, seat);
		let b = online ? unpackFrame(online.latest) : fresh();
		let deadline = online ? online.receivedAt + online.latest.remainingMs : 0;
		let finished = Boolean(online?.latest.result);
		let publicFrame: BattleFrame | undefined = online?.latest;
		let privatePreview = online?.preview;
		let publicBattle = b;
		let sequence = 0;
		let sentDirection: -1 | 0 | 1 = 0;
		let shownSeconds = -1;
		let drag: Point | undefined;
		let preview: Aim | undefined;
		let pointer: number | undefined;
		const trail: Point[] = [];
		const keys = new Set<string>();
		function canControl() {
			return (
				!online ||
				(!finished &&
					!publicFrame?.replay &&
					(publicFrame?.planning
						? !privatePreview?.locked &&
							seat !== undefined &&
							!!publicBattle.tanks[seat] &&
							isAlive(publicBattle.tanks[seat])
						: b.active === seat) &&
					b.phase === "move" &&
					performance.now() < deadline)
			);
		}
		function send(action: Action) {
			if (
				!online?.socket.connected ||
				(!canControl() &&
					!(
						action.kind === "cancel" &&
						publicFrame?.planning &&
						privatePreview?.locked &&
						!publicFrame.replay
					))
			)
				return;
			online.socket.timeout(2500).emit(
				"input",
				{
					match: online.initial.match,
					turn: b.turn,
					sequence: sequence++,
					action,
				},
				(error, response) => {
					if (action.kind !== "move")
						setInputError(
							error ? "サーバーから応答がありません" : (response?.error ?? ""),
						);
				},
			);
		}
		function moveOnline(direction: -1 | 0 | 1) {
			if (!online || direction === sentDirection) return;
			sentDirection = direction;
			send({ kind: "move", direction });
		}
		function play(name: string) {
			if (!enabled.current) return;
			audio.current[name] ??= new Audio(`/se/${name}.mp3`);
			const clip = audio.current[name];
			clip.volume = 0.32;
			clip.currentTime = 0;
			void clip.play().catch(() => {
				/* ブラウザが再生を制限しても操作は続ける */
			});
		}
		let lastMoveSound = -Infinity;
		let movementSound = false;
		function syncMovementSound(now: number) {
			const moving = enabled.current && now - lastMoveSound < 140;
			if (moving === movementSound) return;
			movementSound = moving;
			if (moving) {
				audio.current["move-loop"] ??= new Audio("/se/move-loop.mp3");
				audio.current["move-loop"].loop = true;
				play("move-loop");
			} else audio.current["move-loop"]?.pause();
		}
		function cancel() {
			drag = undefined;
			pointer = undefined;
			preview = undefined;
			setAim(undefined);
		}
		function update(next: typeof b) {
			if (next === b) return;
			if (
				next.turn !== b.turn ||
				(next.phase === "move" && b.phase === "settle") ||
				(next.notice === "ワープホールで移動しました" &&
					next.items.length < b.items.length)
			)
				keys.clear();
			if (next.events !== b.events) {
				const last = b.events?.at(-1)?.id ?? 0;
				const added = next.events?.filter((event) => event.id > last) ?? [];
				const clips = new Set<string>();
				for (const event of added) {
					if (event.kind === "shot") clips.add("shot");
					if (event.kind === "item")
						clips.add(event.item === "ワープホール" ? "warp" : "pick-up");
					if (event.kind === "impact")
						clips.add(
							event.effect === "warp"
								? "warp"
								: {
										ground: "ground_hit",
										direct: "direct_hit",
										mine: "mine",
									}[event.contact],
						);
				}
				for (const clip of clips) play(clip);
			}
			if (next.phase !== "move" || next.turn !== b.turn)
				lastMoveSound = -Infinity;
			else if (
				next.tanks.some((tank, i) => {
					const previous = b.tanks[i];
					const distance = previous ? Math.abs(tank.x - previous.x) : 0;
					return (
						isAlive(tank) && tank.vy === 0 && distance > 0 && distance <= 24
					);
				})
			)
				lastMoveSound = performance.now();
			if (!online && next.phase === "out" && b.phase !== "out") {
				const players = next.tanks.filter(isAlive);
				if (players.length === 1) {
					const winner = next.tanks.findIndex(isAlive);
					setLocalWins((wins) =>
						wins.map((count, i) => count + Number(i === winner)),
					);
				}
			}
			if (next.phase === "out" && b.phase !== "out") play("falling");
			if (!next.shell) trail.length = 0;
			b = next;
			setBattle(b);
			draw(b, preview, trail);
		}
		actions.current = {
			reset(stage = b.stage) {
				cancel();
				keys.clear();
				lastMoveSound = -Infinity;
				update({ ...fresh(stage), barrelSupplies: b.barrelSupplies });
			},
			setBarrelSupplies(enabled) {
				update({ ...b, barrelSupplies: enabled });
			},
			select(id: number) {
				if (online) send({ kind: "weapon", index: id });
				else update(chooseWeapon(b, id));
			},
			mine() {
				send({ kind: "mine" });
			},
			cancelBooking() {
				cancel();
				send({ kind: "cancel" });
			},
			skip() {
				cancel();
				if (online) send({ kind: "skip" });
				else update(skip(b));
			},
		};
		function showPreview() {
			const mine = privatePreview;
			if (
				!publicFrame?.planning ||
				publicFrame.replay ||
				!mine ||
				mine.turn !== publicBattle.turn ||
				seat === undefined
			)
				return publicBattle;
			const tanks = publicBattle.tanks.map((t, i) =>
				i === seat
					? { ...mine.tank, ammo: mine.tank.ammo.map((n) => n ?? Infinity) }
					: t,
			);
			return {
				...publicBattle,
				tanks,
				active: seat,
				travel: mine.travel,
				fuel: mine.fuel,
				weapon: mine.weapon,
			};
		}
		function receivePreview(value: PrivatePreview) {
			if (
				!online ||
				value.match !== online.initial.match ||
				value.turn !== publicBattle.turn ||
				publicFrame?.replay
			)
				return;
			privatePreview = value;
			if (value.locked) {
				keys.clear();
				if (drag) cancel();
			}
			setLocked(value.locked);
			update(showPreview());
		}
		function receive(frame: BattleFrame) {
			if (!online || frame.match !== online.initial.match) return;
			if (
				seat === frame.state.active &&
				!frame.planning &&
				!frame.replay &&
				frame.state.phase === "move" &&
				b.turn !== frame.state.turn
			)
				play("turn");
			if (b.turn !== frame.state.turn || frame.result) setInputError("");
			if (
				frame.replay ||
				b.turn !== frame.state.turn ||
				frame.state.phase !== "move" ||
				frame.remainingMs === 0
			) {
				if (drag) cancel();
				keys.clear();
				sentDirection = 0;
			}
			if (frame.state.shell) {
				trail.push(frame.state.shell);
				if (trail.length > 14) trail.shift();
			}
			deadline = performance.now() + frame.remainingMs;
			finished = Boolean(frame.result);
			setResult(frame.result);
			if (privatePreview?.turn !== frame.state.turn) privatePreview = undefined;
			publicFrame = frame;
			setFrameInfo(frame);
			setLocked(Boolean(frame.planning && privatePreview?.locked));
			publicBattle = unpackFrame(frame, publicBattle.ground);
			update(showPreview());
		}
		const point = (e: PointerEvent) => {
			const rect = el.getBoundingClientRect();
			return {
				x: ((e.clientX - rect.left) * WIDTH) / rect.width,
				y: ((e.clientY - rect.top) * HEIGHT) / rect.height,
			};
		};
		function down(e: PointerEvent) {
			if (
				pointer !== undefined ||
				!canControl() ||
				e.button !== 0 ||
				airborne(b) ||
				(b.phase !== "move" && b.phase !== "aim")
			)
				return;
			const p = point(e),
				tank = b.tanks[b.active];
			if (!tank) return;
			if (Math.abs(p.x - tank.x) > 34 || p.y < tank.y - 70 || p.y > tank.y + 8)
				return;
			pointer = e.pointerId;
			drag = p;
			el?.setPointerCapture(pointer);
			if (online) moveOnline(0);
			else update(endMove(b));
		}
		function move(e: PointerEvent) {
			if (!drag) {
				const p = point(e);
				const tank = b.tanks[b.active];
				if (el)
					el.style.cursor =
						canControl() &&
						!airborne(b) &&
						tank &&
						Math.abs(p.x - tank.x) <= 34 &&
						p.y >= tank.y - 70 &&
						p.y <= tank.y + 8
							? "grab"
							: "default";
				return;
			}
			if (pointer !== e.pointerId) return;
			preview = aimFromDrag(drag, point(e));
			setAim(preview);
			draw(b, preview);
		}
		function up(e: PointerEvent) {
			if (!drag || pointer !== e.pointerId) return;
			const shot = aimFromDrag(drag, point(e));
			cancel();
			if (online) {
				keys.clear();
				if (shot) send({ kind: "fire", aim: shot });
			} else {
				const fired = shot ? fire(b, shot) : b;
				update(fired === b ? cancelAim(b) : fired);
			}
			draw(b);
		}
		function blur() {
			keys.clear();
			cancel();
			if (online) moveOnline(0);
			else update(cancelAim(b));
			draw(b);
		}
		function keydown(e: KeyboardEvent) {
			if (e.target instanceof HTMLSelectElement) return;
			if (
				e.code === "KeyM" &&
				!e.repeat &&
				!e.ctrlKey &&
				!e.metaKey &&
				!e.altKey
			) {
				actions.current.mine();
				return;
			}
			if (
				!e.ctrlKey &&
				!e.metaKey &&
				!e.altKey &&
				/^(Digit|Numpad)[1-5]$/.test(e.code)
			) {
				actions.current.select(Number(e.code.slice(-1)) - 1);
				return;
			}
			if (e.code === "Escape") {
				blur();
				return;
			}
			if (
				!["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(e.code) ||
				e.ctrlKey ||
				e.metaKey ||
				e.altKey
			)
				return;
			e.preventDefault();
			if (!e.repeat && b.phase === "move" && canControl()) keys.add(e.code);
		}
		function keyup(e: KeyboardEvent) {
			keys.delete(e.code);
		}
		let frame = 0,
			last = performance.now(),
			dt = 0;
		function loop(now: number) {
			syncMovementSound(now);
			const left = keys.has("KeyA") || keys.has("ArrowLeft");
			const right = keys.has("KeyD") || keys.has("ArrowRight");
			const direction = left === right ? 0 : left ? -1 : 1;
			if (online) {
				const remaining = Math.ceil(Math.max(0, deadline - now) / 1000);
				if (remaining !== shownSeconds) {
					shownSeconds = remaining;
					setSeconds(remaining);
				}
				if (canControl()) moveOnline(drag ? 0 : direction);
				frame = requestAnimationFrame(loop);
				return;
			}
			dt += Math.min((now - last) / 1000, 0.1);
			last = now;
			while (dt >= STEP) {
				if (b.shell) {
					trail.push(b.shell);
					if (trail.length > 14) trail.shift();
				}
				update(tick(b, direction));
				dt -= STEP;
			}
			frame = requestAnimationFrame(loop);
		}
		draw(b);
		const field = el.parentElement;
		const board = el.closest("section");
		const resize = new ResizeObserver(() => {
			if (field && board) {
				const inset =
					el.getBoundingClientRect().left - field.getBoundingClientRect().left;
				board.style.setProperty("--map-inset", `${Math.max(0, inset)}px`);
			}
			draw(b, preview, trail);
		});
		resize.observe(el);
		if (field) resize.observe(field);
		let mounted = true;
		const redrawItems = () => draw(b, preview, trail);
		itemSheet.addEventListener("load", redrawItems);
		void document.fonts
			.load('700 12px "Noto Sans JP"', `${playerNames.join("")}`)
			.then(() => {
				if (mounted) draw(b, preview, trail);
			})
			.catch(() => {
				// 読み込めない場合もシステムフォントで表示する。
			});
		setBattle(b);
		setResult(online?.latest.result);
		if (
			online &&
			seat === b.active &&
			b.phase === "move" &&
			!online.latest.planning
		)
			play("turn");
		online?.socket.on("battle", receive);
		online?.socket.on("preview", receivePreview);
		if (privatePreview) receivePreview(privatePreview);
		frame = requestAnimationFrame(loop);
		window.addEventListener("keydown", keydown);
		window.addEventListener("keyup", keyup);
		window.addEventListener("blur", blur);
		el.addEventListener("pointerdown", down);
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", blur);
		return () => {
			mounted = false;
			itemSheet.removeEventListener("load", redrawItems);
			for (const clip of Object.values(audio.current)) clip.pause();
			online?.socket.off("battle", receive);
			online?.socket.off("preview", receivePreview);
			cancelAnimationFrame(frame);
			resize.disconnect();
			window.removeEventListener("keydown", keydown);
			window.removeEventListener("keyup", keyup);
			window.removeEventListener("blur", blur);
			el.removeEventListener("pointerdown", down);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", blur);
		};
	}, [online]);
	function toggle() {
		enabled.current = !sound;
		setSound(!sound);
		if (sound) for (const clip of Object.values(audio.current)) clip.pause();
	}
	return {
		canvas,
		battle,
		aim,
		sound,
		toggle,
		actions,
		result,
		seconds,
		frameInfo,
		locked,
		inputError,
		localWins,
	};
}

function Gauge({
	label,
	value,
	maximum,
	speed = false,
}: {
	label: string;
	value: number;
	maximum: number;
	speed?: boolean;
}) {
	const width = speed ? 100 : (Math.min(maximum, 160) / 160) * 100;
	const marks = [];
	if (!speed) {
		for (let amount = 25; amount < maximum; amount += 25) {
			marks.push(
				`linear-gradient(#8295a9, #8295a9) ${(amount * 100) / maximum}% / 1px 100% no-repeat`,
			);
		}
		marks.push("#465c75");
	}
	return (
		<div className="gauge">
			<span>{label}</span>
			<div className={speed ? "gauge-space speed-space" : "gauge-space"}>
				<div
					className={speed ? "gauge-track speed" : "gauge-track"}
					style={{
						width: `${width}%`,
						background: speed ? undefined : marks.join(", "),
					}}
				>
					<meter aria-label={label} max={maximum} value={value} />
					<div
						className="gauge-fill"
						aria-hidden="true"
						style={{ width: `${(value / maximum) * 100}%` }}
					/>
				</div>
			</div>
			{!speed && <strong>{value}</strong>}
		</div>
	);
}

function WindIndicator({ level, maximum }: { level: number; maximum: number }) {
	const strength = Math.abs(level);
	const description =
		level === 0
			? "無風"
			: `${level < 0 ? "左向き" : "右向き"}、強さ${strength}（最大${maximum}）`;
	return (
		<span
			className="wind"
			role="img"
			aria-label={`風 ${description}`}
			title={description}
		>
			<span aria-hidden="true">風</span>
			<span className="wind-track" aria-hidden="true">
				<span
					className="wind-fill"
					data-direction={
						level === 0 ? undefined : level < 0 ? "left" : "right"
					}
					data-strength={
						strength <= 3 ? "low" : strength <= 5 ? "medium" : "high"
					}
					style={{
						width: `${(strength / MAX_WIND_LEVEL) * 50}%`,
						...(level < 0 ? { right: "50%" } : { left: "50%" }),
					}}
				/>
			</span>
		</span>
	);
}

function GameBoard({
	online,
	controls,
	back,
}: {
	online?: MatchConnection;
	controls?: ReactNode;
	back?: () => void;
}) {
	const {
		canvas,
		battle: b,
		aim,
		sound,
		toggle,
		actions,
		result,
		seconds,
		frameInfo,
		locked,
		inputError,
		localWins,
	} = useBattle(online);
	const playerNames =
		online?.initial.players.map((player) => player.name) ?? names;
	const seat =
		online?.initial.players.findIndex((p) => p.id === online.playerId) ?? -1;
	const planning = frameInfo?.planning;
	const replay = frameInfo?.replay;
	const localTank = b.tanks[seat];
	const publicTank = frameInfo?.state.tanks[seat];
	const yourTurn =
		!online ||
		Boolean(
			!replay &&
				(planning
					? publicTank && publicTank.hp > 0 && publicTank.y < HEIGHT && !locked
					: b.active === seat),
		);
	const fuel = fuelLeft(b);
	const falling = airborne(b) && b.phase !== "out";
	const available =
		(b.phase === "move" || b.phase === "aim") &&
		yourTurn &&
		(!online || (!result && seconds !== 0));
	const active = b.tanks[b.active];
	const survivors = playerNames.filter((_, id) => {
		const t = b.tanks[id];
		return t && t.hp > 0 && t.y < HEIGHT;
	});
	const winner = online?.initial.players.find(
		(player) => player.id === result?.winnerId,
	);
	const resultReason =
		result?.reason === "multiple"
			? "同時脱落"
			: result && eliminationLabels[result.reason];
	const latestLog = b.events?.flatMap((event) => {
		if (event.kind === "damage")
			return [
				{
					id: event.id,
					text: `${playerNames[event.actor]}の${event.barrel ? "火薬樽への直撃" : event.mine ? "地雷" : weapons[event.weapon]?.name} → ${playerNames[event.target]} −${event.amount} HP`,
				},
			];
		if (event.kind === "item")
			return [
				{
					id: event.id,
					text: `${playerNames[event.actor]}が${event.item}を取得しました`,
				},
			];
		if (event.kind === "elimination")
			return [
				{
					id: event.id,
					text: `${playerNames[event.target]}が脱落しました（${eliminationLabels[event.reason]}）`,
				},
			];
		return [];
	});
	const summaryPlayers =
		result?.players ??
		(!online && b.phase === "out"
			? playerNames.map((name, i) => ({
					id: String(i),
					name,
					hp: b.tanks[i]?.hp ?? 0,
					wins: localWins[i] ?? 0,
					elimination: undefined,
				}))
			: undefined);
	const prompt = result
		? `${winner ? `${winner.name}さんの勝ちです` : result.winnerTeam ? `${result.winnerTeam === "red" ? "赤" : "青"}チームの勝ちです` : "引き分けです"}${resultReason ? `（${resultReason}）` : ""}`
		: replay
			? "予約した行動を再生しています"
			: planning && locked
				? "予約しました。ほかのプレイヤーを待っています"
				: b.phase === "out"
					? `${survivors.length === 1 ? `${survivors[0]}の勝ちです` : "引き分けです"} ／ リセットで再戦できます`
					: falling
						? "戦車が落下しています"
						: b.phase === "aim" || aim
							? planning
								? "離すと砲撃を予約します ／ Escで取り消せます"
								: "離すと発射します ／ Escで取り消せます"
							: b.phase === "flight"
								? "砲弾が飛んでいます"
								: b.phase === "settle"
									? b.notice || "砲弾が着弾しました"
									: publicTank && (publicTank.hp <= 0 || publicTank.y >= HEIGHT)
										? "脱落しました。観戦中です"
										: !yourTurn
											? "相手の操作を待っています"
											: online && seconds === 0
												? "手番が切り替わるまでお待ちください"
												: fuel === 0
													? "燃料が切れました ／ ドラッグで砲撃できます"
													: "左右キーで移動できます ／ 戦車を撃ちたい方向と逆に引いて離します";
	return (
		<main>
			<header>
				<h1>
					<svg viewBox="0 0 48 48" aria-hidden="true">
						<rect width="48" height="48" rx="15" fill="#ffbf47" />
						<path
							d="M10 30V13l9 6h10l9-6v17q-14 13-28 0"
							fill="#fff9db"
							stroke="currentColor"
							strokeWidth="3"
							strokeLinejoin="round"
						/>
						<circle cx="18" cy="26" r="2" />
						<circle cx="30" cy="26" r="2" />
						<path d="M22 30h4l-2 3z" />
					</svg>
					どうぶつ戦車隊
				</h1>
				<nav>
					{online ? (
						controls
					) : (
						<select
							aria-label="マップ"
							value={b.stage}
							onChange={(e) => {
								e.currentTarget.blur();
								actions.current.reset(e.currentTarget.value as Stage);
							}}
						>
							{stages.map((stage) => (
								<option key={stage} value={stage}>
									{maps[stage].name}
								</option>
							))}
						</select>
					)}
					{!online && b.stage === "mine" && <span>火薬樽を毎ラウンド補充</span>}
					{!online && b.stage !== "mine" && (
						<label>
							<input type="checkbox" checked={b.barrelSupplies ?? false}
								onChange={(e) => actions.current.setBarrelSupplies(e.target.checked)} />
							物資に火薬樽を含める
						</label>
					)}
					{back && (
						<button type="button" onClick={back}>
							トップへ戻る
						</button>
					)}
					<details className="game-help">
						<summary>遊び方</summary>
						<div>
							<p>左右キーで移動し、戦車を撃ちたい方向と逆に引いて離します。</p>
							<p>木樽は戦車で通り抜けられます。砲弾が直撃すると爆発し、威力は樽によって異なります。</p>
							<ul>
								{weapons.map((weapon) => (
									<li key={weapon.name}>
										{weapon.name}　{weapon.tip}
									</li>
								))}
							</ul>
							<p>
								物資は回復・燃料・特殊弾・ワープホールです。
								{b.stage === "mine" ? "炭鉱は水位が上がらず、毎ラウンド火薬樽が補充されます。" : "水面の点線は次の水位を示します。"}
							</p>
						</div>
					</details>
					<button type="button" onClick={toggle} aria-pressed={sound}>
						効果音 {sound ? "ON" : "OFF"}
					</button>
					{!online && (
						<button
							type="button"
							onClick={() => {
								if (
									b.phase === "out" ||
									window.confirm("この対戦をリセットしますか？")
								)
									actions.current.reset();
							}}
						>
							↻ リセット
						</button>
					)}
				</nav>
			</header>
			<section>
				<div className="field">
					{online && !result && !replay && b.phase === "move" && (
						<div
							className={`turn-chip ${yourTurn && (seconds ?? 20) <= 5 ? "urgent" : ""}`}
							style={{ borderColor: playerColor(active, b.active) }}
						>
							{yourTurn
								? planning
									? "予約受付中です"
									: "あなたの番です"
								: planning
									? "予約を待っています"
									: `${playerNames[b.active]}の手番です`}
							<span>残り {seconds ?? 20}秒</span>
						</div>
					)}
					{summaryPlayers && (
						<div className="result-card">
							<h2>{prompt.split(" ／ ")[0]?.split("（")[0]}</h2>
							<ul>
								{summaryPlayers.map((p) => (
									<li key={p.id}>
										<strong>{p.name}</strong>
										<span>
											HP {p.hp}
											{p.elimination
												? `・${eliminationLabels[p.elimination]}`
												: ""}
										</span>
										<span>通算 {p.wins}勝</span>
									</li>
								))}
							</ul>
						</div>
					)}
					<canvas
						width={WIDTH * 1.5}
						height={HEIGHT * 1.5}
						ref={canvas}
						aria-label={maps[b.stage].name}
					/>
				</div>
				<div className="panel">
					<div className="gauges">
						<Gauge label="燃料" value={fuel} maximum={b.fuel} />
						<Gauge label="弾速" value={aim?.power ?? 0} maximum={1} speed />
						<WindIndicator level={b.wind} maximum={maxWindLevel(b.stage)} />
					</div>
					<div className="buttons">
						{weapons.map((w, i) => {
							const count = active?.ammo[i] ?? 0;
							return (
								<button
									type="button"
									key={w.name}
									disabled={!available || count === 0}
									title={w.tip}
									aria-pressed={b.weapon === i}
									onClick={() => actions.current.select(i)}
								>
									<kbd>{i + 1}</kbd>
									<span className="item-icon" aria-hidden="true" style={{ backgroundPositionX: `${i * 25}%` }} />
									{w.name}
									<strong>{count === Infinity ? "∞" : count}</strong>
								</button>
							);
						})}
						{online && localTank?.character === "fox" && (
							<button
								type="button"
								disabled={!available || falling || !localTank.minesLeft}
								onClick={() => actions.current.mine()}
							>
								<kbd>M</kbd>
								<span className="item-icon mine-icon" aria-hidden="true" />
								地雷 <strong>{localTank.minesLeft ?? 0}</strong>
							</button>
						)}
						{planning && locked && (
							<button
								type="button"
								className="pass"
								disabled={seconds === 0}
								onClick={() => actions.current.cancelBooking()}
							>
								予約取消
							</button>
						)}
						{!locked && (
							<button
								type="button"
								className="pass"
								disabled={falling || !available}
								onClick={() => actions.current.skip()}
							>
								{planning ? "移動だけ予約" : "ターン終了"}
							</button>
						)}
					</div>
					{frameInfo?.warning && !result && (
						<p className="match-warning">{frameInfo.warning}</p>
					)}
					<div className="summary">
						<b
							style={{
								background: `color-mix(in srgb, ${playerColor(active, b.active)}, white 65%)`,
							}}
						>
							{planning
								? `ラウンド${b.round ?? 1}　予約 ${planning.ready}/${planning.eligible}`
								: replay
									? `ラウンド${b.round ?? 1}　同時再生`
									: `ターン${b.turn}　${result || b.phase === "out" ? "終了" : `${playerNames[b.active]}の手番`}`}
						</b>
						<span role="status">{inputError || prompt}</span>
						<span className="summary-note">
							{!online && b.phase === "move" ? b.notice : ""}
						</span>
					</div>
					{online && latestLog?.length ? (
						<details className="battle-log">
							<summary>ゲームログ</summary>
							<ul>
								{latestLog.slice(-4).map((entry) => (
									<li key={entry.id}>{entry.text}</li>
								))}
							</ul>
						</details>
					) : null}
				</div>
			</section>
		</main>
	);
}

function App() {
	const [screen, setScreen] = useState<"home" | "local" | "online">("home");
	const back = () => setScreen("home");
	if (screen === "local") return <GameBoard back={back} />;
	if (screen === "online")
		return (
			<OnlineLobby
				back={back}
				renderMatch={(connection, controls) => (
					<GameBoard
						key={connection.initial.match}
						online={connection}
						controls={controls}
					/>
				)}
			/>
		);
	return (
		<main className="game-menu">
			<header>
				<h1>ゲーム一覧</h1>
			</header>
			<section className="game-menu-card">
				<h2>
					<img src="/cat-mark.svg" alt="" />
					どうぶつ戦車隊
				</h2>
				<div className="game-menu-actions">
					<button type="button" onClick={() => setScreen("online")}>
						オンライン対戦
					</button>
					<button type="button" onClick={() => setScreen("local")}>
						ローカル対戦
					</button>
				</div>
			</section>
		</main>
	);
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
