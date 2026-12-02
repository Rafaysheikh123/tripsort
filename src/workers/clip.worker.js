// Web Worker: CLIP image/text embeddings and zero-shot scene labels.
import {
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  env,
} from '@huggingface/transformers'

env.allowLocalModels = false

const MODEL_ID = 'Xenova/clip-vit-base-patch32'
// CPU fallback for the vision model. On 120 test photos, 4-bit q4 (64 MB) matched the GPU model's
// scene for 97 photos (median cosine 0.96); 8-bit q8 (89 MB) only for 81 (median cosine 0.87).
const WASM_VISION_DTYPE = 'q4'

let processor = null
let tokenizer = null
let visionModel = null
let textModel = null
let visionDevice = null
let webgpuFailed = false

function l2Normalise(vec) {
  let sum = 0
  for (let i = 0; i < vec.length; i++) {
    sum += vec[i] * vec[i]
  }
  const norm = Math.sqrt(sum)
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) {
      vec[i] /= norm
    }
  }
  return vec
}

function extractRows(tensor) {
  const converted = tensor.type !== 'float32' ? tensor.to('float32') : null
  const src = converted || tensor
  try {
    const [batch, dim] = src.dims
    const data = src.data
    const rows = new Array(batch)
    for (let i = 0; i < batch; i++) {
      const offset = i * dim
      const vec = new Float32Array(dim)
      vec.set(data.subarray(offset, offset + dim))
      rows[i] = l2Normalise(vec)
    }
    return rows
  } finally {
    converted?.dispose?.()
  }
}

function reportProgress(info) {
  self.postMessage({ type: 'progress', payload: info })
}

async function disposeVisionModel() {
  await visionModel?.dispose?.()
  visionModel = null
}

async function loadVisionModel(targetDevice, targetDtype) {
  visionModel = await CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, {
    device: targetDevice,
    dtype: targetDtype,
    progress_callback: reportProgress,
  })
  visionDevice = targetDevice
}

async function pickWebgpuDtype() {
  if (typeof navigator === 'undefined' || !navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) return null
  return adapter.features.has('shader-f16') ? 'fp16' : 'fp32'
}

// Loads only the tokenizer and text model, so text search never loads the vision model.
async function initTextModel() {
  if (!tokenizer) {
    tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID, {
      progress_callback: reportProgress,
    })
  }
  if (!textModel) {
    // Text model only embeds short prompts and queries, so keep it on wasm/q8 to cut download size.
    textModel = await CLIPTextModelWithProjection.from_pretrained(MODEL_ID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: reportProgress,
    })
  }
}

async function initModels() {
  if (processor && tokenizer && visionModel && textModel && visionDevice) {
    return { device: visionDevice }
  }

  if (!processor) {
    processor = await AutoProcessor.from_pretrained(MODEL_ID, {
      progress_callback: reportProgress,
    })
  }
  await initTextModel()

  if (!visionModel) {
    const webgpuDtype = await pickWebgpuDtype().catch(() => null)
    if (webgpuDtype) {
      try {
        await loadVisionModel('webgpu', webgpuDtype)
        return { device: visionDevice }
      } catch (err) {
        console.warn(`WebGPU (${webgpuDtype}) init failed, falling back to wasm/${WASM_VISION_DTYPE}:`, err)
        await disposeVisionModel()
      }
    }
    await loadVisionModel('wasm', WASM_VISION_DTYPE)
  }

  return { device: visionDevice }
}

// Embedding: tokenize prompts and compute L2-normalised CLIP text embeddings.
async function embedText(texts) {
  if (!texts.length) return { embeddings: [], transfer: [] }
  const textInputs = tokenizer(texts, { padding: true, truncation: true })
  try {
    const { text_embeds } = await textModel(textInputs)
    const rows = extractRows(text_embeds)
    text_embeds.dispose?.()
    return {
      embeddings: rows,
      transfer: rows.map((vec) => vec.buffer),
    }
  } finally {
    textInputs.input_ids?.dispose?.()
    textInputs.attention_mask?.dispose?.()
  }
}

// Embedding: preprocess a batch of thumbnails and compute L2-normalised CLIP image embeddings.
async function embedImages(items) {
  if (!items.length) return { results: [], transfer: [] }
  const rawImages = await Promise.all(items.map((item) => RawImage.fromBlob(item.blob)))
  const imageInputs = await processor(rawImages)
  try {
    let rows
    try {
      const { image_embeds } = await visionModel(imageInputs)
      rows = extractRows(image_embeds)
      image_embeds.dispose?.()
    } catch (err) {
      if (visionDevice === 'webgpu' && !webgpuFailed) {
        webgpuFailed = true
        console.warn(`WebGPU inference failed, reloading vision model on wasm/${WASM_VISION_DTYPE}:`, err)
        await disposeVisionModel()
        await loadVisionModel('wasm', WASM_VISION_DTYPE)
        self.postMessage({ type: 'device', payload: { device: visionDevice } })
        const { image_embeds } = await visionModel(imageInputs)
        rows = extractRows(image_embeds)
        image_embeds.dispose?.()
      } else {
        throw err
      }
    }
    const results = items.map((item, i) => ({
      path: item.path,
      embedding: rows[i],
    }))
    return {
      results,
      transfer: rows.map((vec) => vec.buffer),
    }
  } finally {
    imageInputs.pixel_values?.dispose?.()
  }
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data
  try {
    if (type === 'init') {
      const result = await initModels()
      self.postMessage({ id, ok: true, result })
    } else if (type === 'initText') {
      await initTextModel()
      self.postMessage({ id, ok: true, result: null })
    } else if (type === 'embedText') {
      const { embeddings, transfer } = await embedText(payload)
      self.postMessage({ id, ok: true, result: embeddings }, transfer)
    } else if (type === 'embedImages') {
      const { results, transfer } = await embedImages(payload)
      self.postMessage({ id, ok: true, result: results }, transfer)
    } else {
      throw new Error(`Unknown worker message type: ${type}`)
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err),
    })
  }
}
