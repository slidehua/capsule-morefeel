import { config } from './config'
import { seededRandom } from './materials'

type Cue = 'paper' | 'roll' | 'seal' | 'splash' | 'water'

export class AudioController {
  private context?: AudioContext
  private master?: GainNode
  private noise?: AudioBuffer
  private music?: HTMLAudioElement
  private musicNode?: MediaElementAudioSourceNode
  private musicGain?: GainNode
  private water?: { source: AudioBufferSourceNode; gain: GainNode }
  private muted = false
  private musicOn = false
  private volume = config.audio.initialVolume
  private lastPaper = 0
  private lastMusicTime = 0
  private cueSubscribers = new Set<(name: string, time: number) => void>()

  get musicAvailable() { return Boolean(config.audio.musicPath) }
  get musicTime() { return this.music?.currentTime ?? 0 }

  unlock() {
    const browser = window as Window & { webkitAudioContext?: typeof AudioContext }
    const Context = window.AudioContext ?? browser.webkitAudioContext
    if (!Context) return
    if (!this.context) {
      const audio = this.context = new Context()
      this.master = audio.createGain()
      this.master.gain.value = this.muted ? 0 : this.volume
      this.master.connect(audio.destination)
      const source = this.noise = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate)
      const array = source.getChannelData(0), random = seededRandom(66)
      let brown = 0
      for (let i = 0; i < array.length; i++) {
        const white = random() * 2 - 1
        brown = .92 * brown + white * .08
        array[i] = .57 * white + .43 * brown
      }
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
  }

  setMute(value: boolean) {
    this.muted = value
    this.applyGain()
  }

  setVolume(value: number) {
    this.volume = value
    this.applyGain()
  }

  private applyGain() {
    if (!this.context || !this.master) return
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, .035)
  }

  async setMusic(value: boolean) {
    this.musicOn = value
    if (!value) {
      this.music?.pause()
      return false
    }
    this.unlock()
    if (!this.musicAvailable || !this.context || !this.master) return false
    if (!this.music) {
      this.music = new Audio(new URL(config.audio.musicPath, new URL(import.meta.env.BASE_URL, document.baseURI)).href)
      this.music.preload = 'none'
      this.music.loop = true
      this.musicNode = this.context.createMediaElementSource(this.music)
      this.musicGain = this.context.createGain()
      this.musicGain.gain.value = config.audio.musicGain
      this.musicNode.connect(this.musicGain).connect(this.master)
    }
    try {
      await this.music.play()
      return this.musicOn
    } catch {
      this.musicOn = false
      return false
    }
  }

  onMusicCue(listener: (name: string, time: number) => void) {
    this.cueSubscribers.add(listener)
    return () => this.cueSubscribers.delete(listener)
  }

  tick() {
    if (!this.musicOn || !this.music || this.music.paused) return
    const current = this.music.currentTime
    const previous = current < this.lastMusicTime ? -1 : this.lastMusicTime
    for (const [name, time] of Object.entries(config.audio.cues)) {
      if (previous < time && time <= current) this.cueSubscribers.forEach(callback => callback(name, time))
    }
    this.lastMusicTime = current
  }

  play(cue: Cue) {
    const a = this.context, master = this.master
    if (!a || !master || !this.noise || a.state !== 'running') return
    const time = a.currentTime
    if (cue === 'paper' && time - this.lastPaper < .12) return
    if (cue === 'paper') this.lastPaper = time
    const settings = {
      paper: { freq: 1650, gain: .13, duration: .13, pan: -.18 },
      roll: { freq: 1050, gain: .22, duration: .32, pan: -.14 },
      seal: { freq: 2250, gain: .20, duration: .081, pan: .19 },
      splash: { freq: 880, gain: .35, duration: .46, pan: .24 },
      water: { freq: 155, gain: .105, duration: 0, pan: .13 },
    }[cue]
    const noise = a.createBufferSource(), filter = a.createBiquadFilter(), gain = a.createGain()
    const pan = a.createStereoPanner?.()
    noise.buffer = this.noise
    noise.playbackRate.value = cue === 'water' ? .53 : .84 + Math.random() * .26
    filter.type = cue === 'water' ? 'lowpass' : 'bandpass'
    filter.frequency.value = settings.freq
    filter.Q.value = cue === 'water' ? .7 : .8
    gain.gain.value = .001
    noise.connect(filter).connect(gain)
    if (pan) {
      pan.pan.value = settings.pan
      gain.connect(pan).connect(master)
    } else gain.connect(master)
    gain.gain.exponentialRampToValueAtTime(settings.gain, time + (cue === 'water' ? .62 : .018))
    noise.onended = () => {
      noise.disconnect()
      filter.disconnect()
      gain.disconnect()
      pan?.disconnect()
    }
    if (cue === 'water') {
      this.stopWater()
      noise.loop = true
      noise.start(time)
      this.water = { source: noise, gain }
      return
    }
    gain.gain.exponentialRampToValueAtTime(.001, time + settings.duration)
    noise.start(time, Math.random() * .6)
    noise.stop(time + settings.duration + .02)
    if (cue === 'seal' || cue === 'splash') {
      const tone = a.createOscillator(), envelope = a.createGain()
      tone.type = 'sine'
      tone.frequency.setValueAtTime(cue === 'seal' ? 890 : 208, time)
      tone.frequency.exponentialRampToValueAtTime(cue === 'seal' ? 510 : 62, time + .105)
      envelope.gain.setValueAtTime(.09, time)
      envelope.gain.exponentialRampToValueAtTime(.001, time + .12)
      tone.connect(envelope).connect(master)
      tone.onended = () => { tone.disconnect(); envelope.disconnect() }
      tone.start(time)
      tone.stop(time + .13)
    }
  }

  stopWater() {
    if (!this.context || !this.water) return
    const time = this.context.currentTime
    this.water.gain.gain.cancelScheduledValues(time)
    this.water.gain.gain.setTargetAtTime(.001, time, .3)
    this.water.source.stop(time + 1.5)
    this.water = undefined
  }

  dispose() {
    this.music?.pause()
    if (this.music) this.music.removeAttribute('src')
    this.musicNode?.disconnect()
    this.musicGain?.disconnect()
    this.cueSubscribers.clear()
    void this.context?.close().catch(() => {})
  }
}
