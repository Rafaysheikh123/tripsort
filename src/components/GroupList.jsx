// A list of photo groups that keeps at most ~300 thumbnails open at once.
import { useMemo, useState } from 'react'
import GroupView from './GroupView.jsx'

const MAX_EXPANDED_THUMBS = 300
const INITIAL_EXPANDED_BUDGET = 240
const DEFAULT_GROUP_SHOWN = 60

export default function BudgetedGroupList({ groups, getKey, getTitle }) {
  const [expandedOrder, setExpandedOrder] = useState(() => {
    const initial = []
    let budget = 0
    for (const g of groups) {
      const cost = Math.min(DEFAULT_GROUP_SHOWN, g.photos.length)
      if (initial.length === 0 || budget + cost <= INITIAL_EXPANDED_BUDGET) {
        initial.push(getKey(g))
        budget += cost
      }
    }
    return initial
  })

  const expandedSet = useMemo(() => new Set(expandedOrder), [expandedOrder])

  function handleToggle(key) {
    setExpandedOrder((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key)
      }
      const byKey = new Map(groups.map((g) => [getKey(g), g]))
      const targetCost = Math.min(DEFAULT_GROUP_SHOWN, byKey.get(key)?.photos.length ?? 0)
      const next = [...prev]
      const costOf = (keys) =>
        keys.reduce(
          (sum, k) => sum + Math.min(DEFAULT_GROUP_SHOWN, byKey.get(k)?.photos.length ?? 0),
          0,
        )
      while (next.length > 0 && costOf(next) + targetCost > MAX_EXPANDED_THUMBS) {
        next.shift()
      }
      next.push(key)
      return next
    })
  }

  return (
    <div className="days-list">
      {groups.map((group) => {
        const key = getKey(group)
        return (
          <GroupView
            key={key}
            title={getTitle(group)}
            photos={group.photos}
            expanded={expandedSet.has(key)}
            onToggle={() => handleToggle(key)}
          />
        )
      })}
    </div>
  )
}
