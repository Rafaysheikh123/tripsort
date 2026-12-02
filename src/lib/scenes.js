// Scene definitions and zero-shot CLIP classification.
import { cosine } from './similarity.js'

export const MIN_SCENE_PROB = 0.35

export const SCENES = [
  { label: 'Beach', prompt: 'a photo of a beach and the sea' },
  { label: 'Mountains', prompt: 'a photo of mountains' },
  { label: 'Food', prompt: 'a photo of food on a plate' },
  { label: 'Temple', prompt: 'a photo of a temple' },
  { label: 'City Street', prompt: 'a photo of a busy city street' },
  { label: 'Nature', prompt: 'a photo of trees, a forest or a park' },
  { label: 'Night', prompt: 'a photo taken at night' },
  { label: 'Selfie', prompt: 'a selfie of one person' },
  { label: 'Group Photo', prompt: 'a group photo of several people' },
  { label: 'Screenshot', prompt: 'a screenshot of a phone screen' },
  { label: 'Document', prompt: 'a photo of a document or receipt' },
  { label: 'Vehicle', prompt: 'a photo of a car, bus or train' },
  { label: 'Indoor Party', prompt: 'a photo of people at an indoor party' },
]

// Zero-shot classification: softmax over scaled cosine similarities against scene prompts.
export function classify(embedding, promptEmbeds) {
  const logits = new Float64Array(promptEmbeds.length)
  let maxLogit = -Infinity

  for (let i = 0; i < promptEmbeds.length; i++) {
    const logit = cosine(embedding, promptEmbeds[i]) * 100
    logits[i] = logit
    if (logit > maxLogit) maxLogit = logit
  }

  let sumExp = 0
  const exps = new Float64Array(promptEmbeds.length)
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit)
    exps[i] = e
    sumExp += e
  }

  let bestIndex = 0
  let bestProb = 0
  for (let i = 0; i < exps.length; i++) {
    const prob = exps[i] / sumExp
    if (prob > bestProb) {
      bestProb = prob
      bestIndex = i
    }
  }

  if (bestProb < MIN_SCENE_PROB) {
    return { scene: 'Other', sceneScore: bestProb }
  }
  return { scene: SCENES[bestIndex].label, sceneScore: bestProb }
}
