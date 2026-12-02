// Moving-average ETA and throughput formatter over the last 5 batches.

const WINDOW_SIZE = 5

export function createEtaTracker(total) {
  const recent = []

  function format(done) {
    const countPart = `${done.toLocaleString()} / ${total.toLocaleString()}`
    if (!recent.length || done === 0) {
      return `${countPart} · estimating…`
    }

    let sumCount = 0
    let sumMs = 0
    for (const item of recent) {
      sumCount += item.count
      sumMs += item.ms
    }
    if (sumCount <= 0 || sumMs <= 0) {
      return `${countPart} · estimating…`
    }

    const photosPerSec = (sumCount / sumMs) * 1000
    const speedLabel =
      photosPerSec >= 1
        ? `${Math.round(photosPerSec).toLocaleString()} photos/sec`
        : `${photosPerSec.toFixed(1)} photos/sec`

    const remainingMs = (sumMs / sumCount) * Math.max(0, total - done)
    if (remainingMs < 60_000) {
      const secs = Math.max(1, Math.round(remainingMs / 1000))
      return `${countPart} · about ${secs} sec left · ${speedLabel}`
    }
    const mins = Math.max(1, Math.round(remainingMs / 60_000))
    return `${countPart} · about ${mins} min left · ${speedLabel}`
  }

  return {
    initialText: () => `${(0).toLocaleString()} / ${total.toLocaleString()} · estimating…`,
    recordBatch(count, ms, done) {
      if (count > 0 && ms > 0) {
        recent.push({ count, ms })
        if (recent.length > WINDOW_SIZE) recent.shift()
      }
      return format(done)
    },
    format,
  }
}
