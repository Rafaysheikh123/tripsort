// Gemini state for the app: the AI mode, saved answers, the confirm before sending, and the running job
// with stop, pause on quota and resume (AI_MODES.md sections 4 and 4b).
import { useRef, useState } from 'react'
import { getMeta, setMeta } from '../lib/db.js'
import { GeminiError, getGeminiKey, removeGeminiKey, wait } from '../lib/gemini.js'
import {
  DEFAULT_TASKS,
  applyGeminiToPhotos,
  countPlan,
  emptyAnswers,
  loadGeminiAnswers,
  planGemini,
  runGeminiPlan,
  writeTripStory,
} from '../lib/geminiPass.js'

// A job over more than 200 photos (or over every photo) gets the Gemini analysis screen and a saved job record.
const LONG_JOB = 200
const QUOTA_RETRY_FOR_MS = 5 * 60_000
const QUOTA_PAUSE_MS = 60 * 60_000

async function acquireWakeLock() {
  try {
    return await navigator.wakeLock?.request('screen')
  } catch {
    return null
  }
}

export default function useGemini({ getPhotos, getDayGroups, getBlurThreshold, placeName, applyPhotoChanges }) {
  const [mode, setModeState] = useState('gpu')
  const [tasks, setTasks] = useState(DEFAULT_TASKS)
  // The runner fills answersRef as answers arrive; `answers` is a snapshot for rendering.
  const answersRef = useRef(emptyAnswers())
  const [answers, setAnswers] = useState(emptyAnswers)
  const [run, setRun] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [connect, setConnect] = useState(null)
  const [keyVersion, setKeyVersion] = useState(0)

  const modeRef = useRef(mode)
  const tasksRef = useRef(tasks)
  const abortRef = useRef(null)
  const tryNowRef = useRef(null)
  const runRef = useRef(null)

  const bump = () => setAnswers({ ...answersRef.current })
  function updateRun(patch) {
    runRef.current = runRef.current ? { ...runRef.current, ...patch } : null
    setRun(runRef.current)
  }

  function saveJob(extra = {}) {
    const r = runRef.current
    if (!r?.long) return
    setMeta('geminiJob', {
      task: 'analysis',
      total: r.total,
      done: r.done,
      failed: r.failed,
      status: r.status,
      resumeAt: r.resumeAt || null,
      startedAt: r.startedAt,
      ...extra,
    })
  }

  // Restores mode, tasks, saved answers and a job that was stopped (or the tab closed) mid-way.
  async function loadSaved() {
    const [savedMode, savedTasks, job, saved] = await Promise.all([getMeta('mode'), getMeta('geminiTasks'), getMeta('geminiJob'), loadGeminiAnswers()])
    const nextMode = savedMode && (savedMode === 'gpu' || getGeminiKey()) ? savedMode : 'gpu'
    modeRef.current = nextMode
    setModeState(nextMode)
    if (savedTasks) {
      tasksRef.current = savedTasks
      setTasks(savedTasks)
    }
    answersRef.current = saved
    bump()
    if (job && job.status !== 'done' && nextMode !== 'gpu') {
      runRef.current = { ...job, status: job.status === 'paused-quota' ? 'paused-quota' : 'stopped', long: true, samples: [], recent: [] }
      setRun(runRef.current)
    }
  }

  function persistMode(next, nextTasks = tasksRef.current) {
    modeRef.current = next
    tasksRef.current = nextTasks
    setModeState(next)
    setTasks(nextTasks)
    setMeta('mode', next)
    setMeta('geminiTasks', nextTasks)
  }

  // Applies label and blur answers to the photos (Gemini scenes, kept blurry photos).
  function applyToPhotos() {
    const changed = applyGeminiToPhotos(getPhotos(), answersRef.current, modeRef.current)
    if (changed.length) applyPhotoChanges(changed)
  }

  // Plans what would be sent and opens the confirm. `only` limits it to one folder.
  async function prepare({ only = null, modeOverride } = {}) {
    const runMode = modeOverride || modeRef.current
    if (runMode === 'gpu' || !getGeminiKey()) return
    if (runRef.current?.status === 'running') return
    const photos = getPhotos()
    if (!photos.length) return
    const steps = planGemini({ mode: runMode, tasks: tasksRef.current, photos, dayGroups: getDayGroups(), blurThreshold: getBlurThreshold(), answers: answersRef.current, only })
    const count = await countPlan(steps, photos, answersRef.current)
    const textWork = steps.some((s) => (s.id === 'best' && !answersRef.current.trip.has('story')) || (s.id === 'chips' && !answersRef.current.trip.has('chips')))
    if (count === 0 && !textWork) return
    // "Gemini for every photo", "Caption every photo" and any run over 200 photos are long jobs.
    const long = count > LONG_JOB || (count > 0 && (runMode === 'api' || tasksRef.current.captionAll))
    setConfirm({ steps, count, textOnly: count === 0, long, only })
  }

  async function start(steps, { long }) {
    setConfirm(null)
    const controller = new AbortController()
    abortRef.current = controller
    const wakeLock = await acquireWakeLock()
    let quotaSince = 0
    let quotaTries = 0
    runRef.current = { status: 'running', long, step: '', done: 0, total: 0, failed: 0, startedAt: Date.now(), samples: [], recent: [], message: null }
    setRun(runRef.current)

    // Rate limit / quota: back off for up to 5 minutes, then pause until the retry time (or 1 hour).
    async function onQuota(err) {
      if (!quotaSince) quotaSince = Date.now()
      if (Date.now() - quotaSince < QUOTA_RETRY_FOR_MS) {
        quotaTries += 1
        await wait(Math.min(60_000, 2000 * 2 ** quotaTries), controller.signal)
        return true
      }
      const resumeAt = Date.now() + (err.retryAfterMs || QUOTA_PAUSE_MS)
      updateRun({ status: 'paused-quota', resumeAt })
      saveJob()
      await Promise.race([
        wait(resumeAt - Date.now(), controller.signal),
        new Promise((resolve) => {
          tryNowRef.current = resolve
        }),
      ])
      tryNowRef.current = null
      quotaSince = 0
      quotaTries = 0
      updateRun({ status: 'running', resumeAt: null })
      saveJob()
      return true
    }

    try {
      const result = await runGeminiPlan(steps, {
        photos: getPhotos(),
        answers: answersRef.current,
        signal: controller.signal,
        placeName,
        onQuota,
        onProgress: (p) => {
          const samples = [...(runRef.current?.samples || []), { t: Date.now(), done: p.done }].slice(-12)
          updateRun({ step: p.step, done: p.done, total: p.total, failed: p.failed, samples })
          saveJob()
        },
        onAnswers: (task, entries) => {
          if (task === 'label' || task === 'blur') applyToPhotos()
          if (task === 'label' || task === 'place') updateRun({ recent: entries.slice(0, 4).map(([path]) => path) })
          bump()
        },
      })
      updateRun({ status: 'done', done: result.done, total: result.total, failed: result.failed })
      saveJob()
    } catch (err) {
      if (err.name === 'AbortError') {
        if (runRef.current?.status !== 'done') updateRun({ status: 'stopped' })
      } else {
        updateRun({ status: 'stopped', message: err instanceof GeminiError ? `${err.message} Laptop results are kept.` : err.message })
      }
      saveJob()
    } finally {
      abortRef.current = null
      wakeLock?.release?.().catch(() => {})
    }
  }

  function stop() {
    abortRef.current?.abort()
    if (runRef.current && runRef.current.status !== 'done') {
      updateRun({ status: 'stopped' })
      saveJob()
    }
  }

  // "Finish the rest on laptop": stop, keep what Gemini already did, and close the job.
  function finishOnLaptop() {
    abortRef.current?.abort()
    updateRun({ status: 'done' })
    saveJob()
  }

  function setMode(next) {
    if (next === modeRef.current) return
    if (next === 'gpu') {
      stop()
      persistMode('gpu')
      setRun(null)
      runRef.current = null
      return
    }
    if (!getGeminiKey()) {
      setConnect({ reason: 'run', mode: next })
      return
    }
    const nextTasks = next === 'hybrid' ? { ...tasksRef.current, captionAll: false } : tasksRef.current
    persistMode(next, nextTasks)
    applyToPhotos()
    prepare()
  }

  // Connect dialog finished: save tasks, switch mode, and (after a scan) plan what to send.
  function connected(chosenTasks) {
    const reason = connect?.reason
    const next = connect?.mode && connect.mode !== 'gpu' ? connect.mode : 'hybrid'
    setConnect(null)
    setKeyVersion((v) => v + 1)
    persistMode(next, chosenTasks)
    if (reason === 'run') {
      applyToPhotos()
      prepare({ modeOverride: next })
    }
    return next
  }

  function removeKey() {
    removeGeminiKey()
    setKeyVersion((v) => v + 1)
    setMode('gpu')
    stop()
    persistMode('gpu')
  }

  async function rewriteStory(words) {
    const story = await writeTripStory({ answers: answersRef.current, photos: getPhotos(), placeName, words })
    answersRef.current.trip.set('story', story)
    bump()
    return story
  }

  return {
    mode,
    tasks,
    answers,
    run,
    confirm,
    connect,
    keyVersion,
    loadSaved,
    persistMode,
    setMode,
    prepare,
    start,
    stop,
    finishOnLaptop,
    tryNow: () => tryNowRef.current?.(),
    cancelConfirm: () => setConfirm(null),
    openConnect: (reason = 'run', forMode = modeRef.current === 'gpu' ? 'hybrid' : modeRef.current) => setConnect({ reason, mode: forMode }),
    closeConnect: () => setConnect(null),
    connected,
    removeKey,
    rewriteStory,
    clearRun: () => {
      runRef.current = null
      setRun(null)
    },
  }
}
