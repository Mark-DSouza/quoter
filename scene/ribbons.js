export const PARTICLES = 230000
export const BATCH = 64

// Pack many small ribbons into one indexed mesh. The vertex shader uses
// the same stride to recover the original particle ID within the batch.
export function ribbonBatch(columns) {
  const stride = 2 * columns.length
  const position = new Float32Array(BATCH * stride * 3)
  const index = []
  for (let i = 0; i < BATCH; i++) {
    for (let c = 0; c < columns.length; c++) {
      const [t, cap] = columns[c]
      const a = i * stride + c * 2
      position.set([t, -1, cap, t, 1, cap], a * 3)
      if (c + 1 < columns.length) index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  return { position, index, stride }
}

export function splitParticles(dotShare) {
  const dots = Math.round(PARTICLES * dotShare)
  const streaks = PARTICLES - dots
  return { dots, streaks, dotBatches: Math.ceil(dots / BATCH), streakBatches: Math.ceil(streaks / BATCH) }
}
