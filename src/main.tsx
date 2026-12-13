import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { config } from './config'
import type { Phase } from './interaction'
import { Scene } from './scene'
import { lyrics } from './lyrics'
import './style.css'

const { copy } = config
const prompts: Record<Phase, string> = {
  WRITING: copy.writing, ROLLING: copy.rolling, INSERTING: copy.inserting,
  SEALING: copy.sealing, DROPPING: copy.dropping, DISSOLVING: copy.dissolving,
  STILLNESS: copy.stillness,
}
type ActionPhase = keyof typeof copy.actions

function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const edge = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const root = useRef<HTMLElement>(null)
  const uiAction = useRef<HTMLButtonElement>(null)
  const soundControl = useRef<HTMLButtonElement>(null)
  const soundPanel = useRef<HTMLElement>(null)
  const scene = useRef<Scene | null>(null)
  const focusAction = useRef(false)
  const lastLyric = useRef(-1)
  const composing = useRef(false)
  const [phase, setPhase] = useState<Phase>('WRITING')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [lyric, setLyric] = useState<(typeof lyrics)[number]>()
  const [fits, setFits] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [soundOpen, setSoundOpen] = useState(false)
  const [muted, setMuted] = useState(false)
  const [music, setMusic] = useState(false)
  const [musicError, setMusicError] = useState(false)
  const [volume, setVolume] = useState(config.audio.initialVolume)

  useEffect(() => {
    if (!canvas.current || !editor.current || !edge.current) return
    let experience: Scene | undefined
    try {
      experience = new Scene(canvas.current, editor.current, edge.current, {
        phase: next => {
          if (next === 'STILLNESS') {
            const windowSize = lastLyric.current < 0 ? lyrics.length : lyrics.length - 1
            const choice = Math.floor(Math.random() * windowSize)
            lastLyric.current = lastLyric.current >= 0 && choice >= lastLyric.current ? choice + 1 : choice
            setLyric(lyrics[lastLyric.current])
          } else if (next === 'WRITING') setLyric(undefined)
          setPhase(next)
          if (next === 'STILLNESS' || next === 'WRITING') {
            setDraft('')
            setFits(true)
            if (input.current) input.current.value = ''
          }
        },
        busy: setBusy,
        unavailable: () => setUnavailable(true),
      })
      scene.current = experience
    } catch (error) {
      console.error('WebGL scene unavailable', error)
      setUnavailable(true)
    }
    const viewport = window.visualViewport
    const updateViewport = () => {
      const onPaper = document.activeElement === input.current
      const keyboard = onPaper && viewport && viewport.height + 110 < window.innerHeight
      root.current?.style.setProperty('--stage-height', keyboard ? `${viewport.height}px` : '100dvh')
      root.current?.toggleAttribute('data-keyboard', Boolean(keyboard))
    }
    const clearOnLeave = () => {
      if (input.current) input.current.value = ''
      scene.current?.dispose()
      scene.current = null
      setDraft('')
    }
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) location.reload() }
    viewport?.addEventListener('resize', updateViewport)
    window.addEventListener('focusin', updateViewport)
    window.addEventListener('focusout', updateViewport)
    window.addEventListener('pagehide', clearOnLeave)
    window.addEventListener('pageshow', onRestore)
    return () => {
      if (scene.current === experience) experience?.dispose()
      scene.current = null
      viewport?.removeEventListener('resize', updateViewport)
      window.removeEventListener('focusin', updateViewport)
      window.removeEventListener('focusout', updateViewport)
      window.removeEventListener('pagehide', clearOnLeave)
      window.removeEventListener('pageshow', onRestore)
    }
  }, [])

  useEffect(() => {
    if (!focusAction.current || busy || phase === 'DISSOLVING') return
    uiAction.current?.focus({ preventScroll: true })
  }, [phase, busy])

  useEffect(() => {
    if (!soundOpen) return
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (!soundPanel.current?.contains(event.target) && !soundControl.current?.contains(event.target)) {
        setSoundOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setSoundOpen(false)
      soundControl.current?.focus()
    }
    window.addEventListener('pointerdown', closeOutside)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [soundOpen])

  const updateDraft = (text: string) => {
    setDraft(text)
    setFits(scene.current?.setDraft(text) ?? true)
  }

  const prepareRoll = () => {
    if (composing.current || !scene.current?.prepareRoll(input.current?.value ?? draft)) return false
    input.current?.blur()
    setDraft('')
    return true
  }

  const performAction = () => {
    focusAction.current = true
    if (phase === 'WRITING') {
      if (!draft.trim()) {
        input.current?.focus({ preventScroll: true })
        return
      }
      if (!prepareRoll()) return
    }
    scene.current?.action()
  }

  const startPaperDrag = (event: ReactPointerEvent) => {
    if (phase !== 'WRITING' || !event.isPrimary || event.button !== 0) return
    if (prepareRoll()) {
      focusAction.current = false
      scene.current?.startDrag(event.nativeEvent)
    }
  }

  const toggleMusic = async () => {
    const audio = scene.current?.audio
    if (!audio?.musicAvailable) return
    const enable = !music
    const played = await audio.setMusic(enable)
    setMusic(played)
    setMusicError(enable && !played)
  }

  const theme = {
    '--ground': config.colors.background, '--ink': config.colors.ink,
    '--text': config.colors.text, '--muted': config.colors.muted, '--accent': config.colors.accent,
    '--panel': config.colors.panel,
    '--handwriting': config.paper.font, '--editor-width': `${config.paper.editorWidth}px`,
    '--paper-pad': `${config.paper.inset}px`, '--paper-font': `${config.paper.fontSize}px`,
    '--paper-line': `${config.paper.lineHeight}px`,
  } as CSSProperties
  const action = copy.actions[phase as ActionPhase]
  const hint = copy.hints[phase as keyof typeof copy.hints]
  const canRoll = Boolean(draft.trim()) && fits
  const actionLabel = phase === 'WRITING' ? (draft.trim() ? copy.actions.ROLLING : copy.writeAction) : action

  return (
    <main ref={root} className="stage" data-phase={phase} data-busy={busy || undefined} style={theme}>
      <canvas ref={canvas} className="scene" aria-hidden="true" />
      <header className="top">
        <span className="work-type">一场互动作品</span>
        <button
          ref={soundControl}
          className="sound-control"
          type="button"
          aria-expanded={soundOpen}
          aria-controls="sound-settings"
          onClick={() => {
            scene.current?.audio.unlock()
            setSoundOpen(!soundOpen)
          }}
        >
          <span aria-hidden="true" className={muted ? 'sound-bars is-muted' : 'sound-bars'}><i /><i /><i /><i /></span>
          {muted ? '已静音' : '声音'}
        </button>
        {soundOpen && <section ref={soundPanel} className="sound-panel" id="sound-settings" aria-label="声音设置">
          <button type="button" role="switch" aria-checked={!muted} onClick={() => {
            scene.current?.audio.unlock()
            scene.current?.audio.setMute(!muted)
            setMuted(!muted)
          }}>全部声音<span>{muted ? '关闭' : '开启'}</span></button>
          <button type="button" role="switch" aria-checked={music} disabled={!scene.current?.audio.musicAvailable} onClick={() => void toggleMusic()}>
            背景音乐<span>{scene.current?.audio.musicAvailable ? (music ? '开启' : '关闭') : '未配置'}</span>
          </button>
          {musicError && <small role="status">音乐暂时无法播放。</small>}
          <label>音量<input type="range" min="0" max="1" step=".01" value={volume} onChange={event => {
            const level = Number(event.currentTarget.value)
            scene.current?.audio.setVolume(level)
            setVolume(level)
          }} /></label>
        </section>}
      </header>
      <div ref={editor} className="paper-editor" inert={phase !== 'WRITING' || unavailable}>
        <textarea
          ref={input}
          data-testid="thought"
          aria-label="写下心事"
          aria-describedby="privacy"
          placeholder={copy.placeholder}
          value={draft}
          maxLength={config.paper.maxLength}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          onFocus={() => scene.current?.audio.unlock()}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={event => {
            composing.current = false
            updateDraft(event.currentTarget.value)
          }}
          onChange={event => updateDraft(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing && !composing.current) {
              event.preventDefault()
              if (draft.trim()) performAction()
            }
          }}
        />
      </div>
      <div ref={edge} className="paper-edge" aria-hidden="true">
        <span hidden={!(phase === 'WRITING' && canRoll) && phase !== 'ROLLING'} onPointerDown={startPaperDrag} />
      </div>
      <section className="intro" aria-label={copy.title}>
        <div className="title">
          <h1>{copy.title}</h1>
          <div className="english" lang="en">{copy.titleEnglish}</div>
        </div>
        <div className="prompt" aria-live="polite">
          {phase === 'STILLNESS' && lyric && !unavailable
            ? <figure className="lyric">
                <blockquote>{lyric[1]}</blockquote>
                <figcaption>《{lyric[0]}》</figcaption>
              </figure>
            : <p key={phase}>{unavailable ? copy.fallback : prompts[phase]}</p>}
        </div>
        {!unavailable && actionLabel && <div className="actions">
          <button ref={uiAction} className="action" type="button" disabled={busy || (phase === 'WRITING' && !fits)} onClick={performAction}>
            <span>{actionLabel}</span><i aria-hidden="true" />
          </button>
          {phase !== 'WRITING' && phase !== 'STILLNESS' && <p className="hint">{hint}</p>}
          {!fits && phase === 'WRITING' && <p className="hint" role="status">{copy.tooLong}</p>}
        </div>}
      </section>
      <footer className="foot"><p id="privacy">{phase === 'STILLNESS' ? copy.stillness : copy.privacy}</p></footer>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
