export type LightingWarning = 'DIM' | 'WASHED_OUT'

export const lightingWarningFromLuma = (luma: number): LightingWarning | null => {
  if (!Number.isFinite(luma)) return null
  if (luma < 45) return 'DIM'
  if (luma > 235) return 'WASHED_OUT'
  return null
}