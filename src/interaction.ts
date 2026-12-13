export type Phase = 'WRITING' | 'ROLLING' | 'INSERTING' | 'SEALING' | 'DROPPING' | 'DISSOLVING' | 'STILLNESS'

const next: Partial<Record<Phase, Phase>> = {
  WRITING: 'ROLLING',
  ROLLING: 'INSERTING',
  INSERTING: 'SEALING',
  SEALING: 'DROPPING',
  DROPPING: 'DISSOLVING',
  DISSOLVING: 'STILLNESS',
  STILLNESS: 'WRITING',
}

export class InteractionController {
  phase: Phase = 'WRITING'
  busy = false
  constructor(private change: (phase: Phase) => void) {}

  advance(expected: Phase) {
    const destination = next[expected]
    if (this.phase !== expected || !destination) return false
    this.phase = destination
    this.busy = false
    this.change(destination)
    return true
  }

  lock(expected: Phase) {
    if (this.phase !== expected || this.busy) return false
    this.busy = true
    return true
  }
}
