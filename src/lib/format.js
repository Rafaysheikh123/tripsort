// Number formatting for counts shown in the UI.
export function formatCount(n) {
  return Number(n || 0).toLocaleString()
}

export function plural(n, one, many = `${one}s`) {
  return `${formatCount(n)} ${n === 1 ? one : many}`
}
