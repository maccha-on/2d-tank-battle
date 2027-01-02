import { createServer } from "node:http";
import { io, type Socket } from "socket.io-client";
import { expect, it, vi } from "vitest";
import type {
	Action,
	BattleFrame,
	ClientEvents,
	PrivatePreview,
	RoomView,
	ServerEvents,
} from "@game-2d-tank/game-core";
import { attachOnline } from "../../server/src/online";

it("6人の予約は本人にだけ届き、取消後に一斉発射できる", async () => {
	const http = createServer(),
		server = attachOnline(http);
	const sockets: Socket<ServerEvents, ClientEvents>[] = [];
	try {
		await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
		const address = http.address();
		if (!address || typeof address === "string")
			throw new Error("ポートがありません");
		const peers = await Promise.all(
			Array.from({ length: 7 }, (_, i) => {
				const socket: Socket<ServerEvents, ClientEvents> = io(
					`http://127.0.0.1:${address.port}`,
					{ autoConnect: false, transports: ["websocket"] },
				);
				sockets.push(socket);
				const frames: BattleFrame[] = [],
					previews: PrivatePreview[] = [],
					rooms: RoomView[][] = [];
				socket.on("battle", (v) => {
					frames.push(v);
				});
				socket.on("preview", (v) => {
					previews.push(v);
				});
				socket.on("rooms", (v) => {
					rooms.push(v);
				});
				return new Promise<{
					socket: typeof socket;
					frames: BattleFrame[];
					previews: PrivatePreview[];
					rooms: RoomView[][];
					name: string;
				}>((resolve, reject) => {
					socket.once("connect", () =>
						resolve({ socket, frames, previews, rooms, name: `参加者${i}` }),
					);
					socket.once("connect_error", reject);
					socket.connect();
				});
			}),
		);
		for (const peer of peers.slice(0, 6))
			expect(
				await peer.socket.timeout(1000).emitWithAck("join", peer.name, 8),
			).toEqual({});
		const [host, guest, , , , , outsider] = peers;
		if (!host || !guest || !outsider) throw new Error("参加者が不足しています");
		expect(
			(
				await outsider.socket
					.timeout(1000)
					.emitWithAck("join", outsider.name, 8)
			).error,
		).toBe("満室です");
		expect(
			await outsider.socket.timeout(1000).emitWithAck("join", outsider.name, 1),
		).toEqual({});
		expect(
			await host.socket
				.timeout(1000)
				.emitWithAck("settings", {
					stage: "meadow",
					barrelSupplies: true,
					format: "team",
					mode: "simultaneous",
				}),
		).toEqual({});
		expect(
			await host.socket.timeout(1000).emitWithAck("character", "fox"),
		).toEqual({});
		expect(await host.socket.timeout(1000).emitWithAck("start")).toEqual({});
		const first = await vi.waitFor(() => {
			const frame = host.frames[0];
			if (!frame?.planning) throw new Error("予約画面を待っています");
			return frame;
		});
		expect(first.players.filter((p) => p.team === "red")).toHaveLength(3);
		expect(first.state.barrelSupplies).toBe(true);
		expect(first.state.barrels).toHaveLength(1);
		expect(first.players.filter((p) => p.team === "blue")).toHaveLength(3);
		expect(outsider.frames).toHaveLength(0);
		const index = first.players.findIndex((p) => p.id === host.socket.id);
		const start = first.state.tanks[index];
		if (!start) throw new Error("戦車がありません");
		let sequence = 0;
		const send = (peer: typeof host, action: Action) =>
			peer.socket
				.timeout(1000)
				.emitWithAck("input", {
					match: first.match,
					turn: first.state.turn,
					sequence: sequence++,
					action,
				});
		expect(await send(host, { kind: "mine" })).toEqual({});
		expect(await send(host, { kind: "move", direction: 1 })).toEqual({});
		await vi.waitFor(() =>
			expect(host.previews.at(-1)?.travel).toBeGreaterThan(0),
		);
		expect(await send(host, { kind: "move", direction: 0 })).toEqual({});
		expect(guest.frames.at(-1)?.state.tanks[index]).toMatchObject({
			x: start.x,
			y: start.y,
		});
		expect(guest.frames.at(-1)?.state.tanks[index]?.minesLeft).toBeUndefined();
		expect(guest.previews.at(-1)?.tank.character).toBe("dog");
		expect(host.previews.at(-1)?.tank.minesLeft).toBe(1);
		expect(await send(host, { kind: "skip" })).toEqual({});
		expect(await send(host, { kind: "cancel" })).toEqual({});
		await vi.waitFor(() =>
			expect(host.previews.at(-1)).toMatchObject({
				locked: false,
				travel: 0,
				tank: { minesLeft: 2 },
			}),
		);
		const aim = { x: 0, y: -1, power: 0.2 };
		expect(await send(host, { kind: "fire", aim })).toEqual({});
		expect(await send(guest, { kind: "fire", aim })).toEqual({});
		for (const peer of peers.slice(2, 6))
			expect(await send(peer, { kind: "skip" })).toEqual({});
		await vi.waitFor(() =>
			expect(
				guest.frames.some((v) => v.replay && v.state.shells?.length === 2),
			).toBe(true),
		);
		await vi.waitFor(
			() =>
				expect(
					guest.frames.some(
						(v) => v.state.turn === 2 && v.ground && v.planning,
					),
				).toBe(true),
			{ timeout: 4000 },
		);
		const a = host.frames.find((v) => v.state.turn === 2 && v.ground)?.ground;
		const b = guest.frames.find((v) => v.state.turn === 2 && v.ground)?.ground;
		expect(
			a &&
				b &&
				Buffer.from(a as Uint8Array).equals(Buffer.from(b as Uint8Array)),
		).toBe(true);
	} finally {
		for (const socket of sockets) socket.disconnect();
		await server.close();
	}
}, 10_000);
