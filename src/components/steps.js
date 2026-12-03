// The four scan steps and their state, from the progress objects the pipeline reports.
import { formatCount } from '../lib/format.js'

export function buildSteps({ progress, scanResult, sceneGroups, dupGroups, peopleData, sceneProgress, modelProgress, qualityProgress, faceProgress, failedPass }) {
  const failed = failedPass?.passName
  const steps = [
    {
      name: 'Read dates and places',
      done: Boolean(scanResult),
      active: !scanResult,
      progress: progress,
      doneText: scanResult ? `${formatCount(scanResult.counts.photos)} done` : '',
    },
    {
      name: 'Scene AI (CLIP)',
      detail: 'beach, food, temple…',
      done: Boolean(sceneGroups),
      active: Boolean(sceneProgress || modelProgress?.visible),
      failed: failed === 'Scenes',
      progress: sceneProgress,
      activeText: modelProgress?.visible ? `Downloading model ${modelProgress.percent}%` : null,
      doneText: sceneGroups ? `${sceneGroups.length} scenes` : '',
    },
    {
      name: 'Duplicates and blur',
      done: Boolean(dupGroups),
      active: Boolean(qualityProgress),
      failed: failed === 'Blur & Duplicates',
      progress: qualityProgress,
      doneText: dupGroups ? `${dupGroups.length} duplicate sets` : '',
    },
    {
      name: 'Faces and people',
      done: Boolean(peopleData),
      active: Boolean(faceProgress),
      failed: failed === 'Faces',
      progress: faceProgress,
      doneText: peopleData ? `${peopleData.cards.length} people` : '',
    },
  ]
  return steps
}
