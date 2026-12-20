import { describe, expect, it } from "vitest";
import { BATCH, ribbonBatch, splitParticles } from "../scene/ribbons.js";

describe("galaxy batches", () => {
  it.each([0.35, 0.4, 0.457, 0.5])("keeps exactly 230,000 particles at a dot share of %s", share => {
    const { dots, streaks, dotBatches, streakBatches } = splitParticles(share);
    expect(dots).toBe(Math.round(230000 * share));
    expect(dots + streaks).toBe(230000);
    for (const [count, batches] of [[dots, dotBatches], [streaks, streakBatches]]) {
      expect(batches * BATCH).toBeGreaterThanOrEqual(count);
      expect((batches - 1) * BATCH).toBeLessThan(count);
    }
  });

  it("keeps triangles within one particle and preserves the end caps", () => {
    const { stride, position, index } = ribbonBatch([[0, -1], [0, 0], [1, 0], [1, 1]]);
    expect(stride).toBe(8);
    expect(index.length).toBe(BATCH * 18);
    for (let i = 0; i < BATCH; i++) {
      const vertices = index.slice(i * 18, (i + 1) * 18);
      expect(vertices.every(v => Math.floor(v / stride) === i)).toBe(true);
      const offset = i * stride * 3;
      expect([...position.slice(offset, offset + 6)]).toEqual([0, -1, -1, 0, 1, -1]);
      expect([...position.slice(offset + 18, offset + 24)]).toEqual([1, -1, 1, 1, 1, 1]);
    }
  });
});
