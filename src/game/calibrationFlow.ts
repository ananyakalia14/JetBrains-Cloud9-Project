export type CalibrationOutcome = 'START' | 'RETRY' | 'OFFER_KEYBOARD' | 'NO_FACE'

export function calibrationOutcome(hasThresholds: boolean, movementTooSmall: boolean, retried: boolean): CalibrationOutcome {
  if (hasThresholds) return 'START'
  if (!movementTooSmall) return 'NO_FACE'
  return retried ? 'OFFER_KEYBOARD' : 'RETRY'
}
