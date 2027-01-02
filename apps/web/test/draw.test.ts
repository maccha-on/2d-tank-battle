import { expect, it } from "vitest";
import { aimDotCount } from "../src/draw.js";

it("照準の点数は弾速が25%の境界を越えるたびに増える", () => {
	const speeds = [0, 0.25, 0.2501, 0.5, 0.5001, 0.75, 0.7501, 1];
	expect(speeds.map(aimDotCount)).toEqual([2, 2, 3, 3, 4, 4, 5, 5]);
});
