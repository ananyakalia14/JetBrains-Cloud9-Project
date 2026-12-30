export interface PaceRace {
  readonly targetScore: number
  readonly delta: number
  readonly playerProgress: number
  readonly recordProgress: number
}

/** Compares the live score with a straight-line pace toward a benchmark. */
export function paceRace(score: number, benchmarkScore: number, elapsedMs: number, durationMs = 45_000): PaceRace {
  const benchmark = Math.max(0, Number.isFinite(benchmarkScore) ? benchmarkScore : 0)
  const player = Math.max(0, Number.isFinite(score) ? score : 0)
  const progress = durationMs > 0 ? Math.min(1, Math.max(0, elapsedMs / durationMs)) : 0
  const targetScore = Math.round(benchmark * progress)
  const scale = Math.max(1, benchmark, player)
  return {
    targetScore,
    delta: Math.round(player - targetScore),
    playerProgress: player / scale,
    recordProgress: targetScore / scale,
  }
}