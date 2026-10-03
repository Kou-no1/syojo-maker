import { useEffect, useMemo, useRef, useState } from 'react'
import type { CertificateLayer, FrameStyle, ImageLayer, PageSettings, TextLayer } from '../../models/template'

type DragMode = 'move' | 'resize'
type GuideOrientation = 'vertical' | 'horizontal'

interface CertificateCanvasProps {
  layers: CertificateLayer[]
  page: PageSettings
  frameStyle: FrameStyle
  previewName: string
  previewScale: number
  selectedLayerId: string | null
  onChangeLayer: (id: string, patch: Partial<CertificateLayer>) => void
  onSelectLayer: (id: string | null) => void
}

interface AlignmentGuide {
  orientation: GuideOrientation
  position: number
}

interface LoadedImage {
  id: string
  image: HTMLImageElement
}

interface DragState {
  id: string
  mode: DragMode
  startX: number
  startY: number
  layerX: number
  layerY: number
  layerWidth: number
  layerHeight: number
}

interface SnapCandidate {
  value: number
  distance: number
  guide: AlignmentGuide
}

const SNAP_THRESHOLD_MM = 2

function drawRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.lineTo(x + width - radius, y)
  context.quadraticCurveTo(x + width, y, x + width, y + radius)
  context.lineTo(x + width, y + height - radius)
  context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height)
  context.lineTo(x + radius, y + height)
  context.quadraticCurveTo(x, y + height, x, y + height - radius)
  context.lineTo(x, y + radius)
  context.quadraticCurveTo(x, y, x + radius, y)
  context.closePath()
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function clampLayerPosition(layer: CertificateLayer, x: number, y: number, page: PageSettings) {
  return {
    x: clamp(x, 0, Math.max(0, page.widthMm - layer.width)),
    y: clamp(y, 0, Math.max(0, page.heightMm - layer.height)),
  }
}

function pickSnapCandidate(candidates: SnapCandidate[]) {
  return candidates
    .filter((candidate) => candidate.distance <= SNAP_THRESHOLD_MM)
    .sort((a, b) => a.distance - b.distance)[0]
}

function snapLayerPosition(
  layer: CertificateLayer,
  nextX: number,
  nextY: number,
  layers: CertificateLayer[],
  page: PageSettings,
) {
  const clamped = clampLayerPosition(layer, nextX, nextY, page)
  const layerLeft = clamped.x
  const layerRight = clamped.x + layer.width
  const layerTop = clamped.y
  const layerBottom = clamped.y + layer.height
  const layerCenterX = clamped.x + layer.width / 2
  const layerCenterY = clamped.y + layer.height / 2
  const pageCenterX = page.widthMm / 2
  const pageCenterY = page.heightMm / 2
  const xCandidates: SnapCandidate[] = [
    {
      value: pageCenterX - layer.width / 2,
      distance: Math.abs(layerCenterX - pageCenterX),
      guide: { orientation: 'vertical', position: pageCenterX },
    },
  ]
  const yCandidates: SnapCandidate[] = [
    {
      value: pageCenterY - layer.height / 2,
      distance: Math.abs(layerCenterY - pageCenterY),
      guide: { orientation: 'horizontal', position: pageCenterY },
    },
  ]

  layers
    .filter((other) => other.id !== layer.id)
    .forEach((other) => {
      const otherLeft = other.x
      const otherRight = other.x + other.width
      const otherTop = other.y
      const otherBottom = other.y + other.height

      ;[otherLeft, otherRight].forEach((targetX) => {
        xCandidates.push({
          value: targetX,
          distance: Math.abs(layerLeft - targetX),
          guide: { orientation: 'vertical', position: targetX },
        })
        xCandidates.push({
          value: targetX - layer.width,
          distance: Math.abs(layerRight - targetX),
          guide: { orientation: 'vertical', position: targetX },
        })
      })

      ;[otherTop, otherBottom].forEach((targetY) => {
        yCandidates.push({
          value: targetY,
          distance: Math.abs(layerTop - targetY),
          guide: { orientation: 'horizontal', position: targetY },
        })
        yCandidates.push({
          value: targetY - layer.height,
          distance: Math.abs(layerBottom - targetY),
          guide: { orientation: 'horizontal', position: targetY },
        })
      })
    })

  const xSnap = pickSnapCandidate(xCandidates)
  const ySnap = pickSnapCandidate(yCandidates)
  const snappedX = xSnap ? clampLayerPosition(layer, xSnap.value, clamped.y, page).x : clamped.x
  const snappedY = ySnap ? clampLayerPosition(layer, snappedX, ySnap.value, page).y : clamped.y
  const guides = [xSnap?.guide, ySnap?.guide].filter((guide): guide is AlignmentGuide => Boolean(guide))

  return { x: snappedX, y: snappedY, guides }
}

function renderText(layer: TextLayer, previewName: string) {
  const base = layer.bind === 'name' ? (layer.template ?? layer.text) : layer.text
  return base.replaceAll('{{name}}', previewName || '氏名')
}

function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  return text.split('\n').flatMap((paragraph) => {
    if (!paragraph) {
      return ['']
    }

    const wrappedLines: string[] = []
    let currentLine = ''

    Array.from(paragraph).forEach((char) => {
      const nextLine = `${currentLine}${char}`

      if (!currentLine || context.measureText(nextLine).width <= maxWidth) {
        currentLine = nextLine
        return
      }

      wrappedLines.push(currentLine)
      currentLine = char
    })

    if (currentLine) {
      wrappedLines.push(currentLine)
    }

    return wrappedLines
  })
}

function drawTextLayer(
  context: CanvasRenderingContext2D,
  layer: TextLayer,
  previewName: string,
  selected: boolean,
) {
  context.save()
  context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2)
  context.rotate((layer.rotation * Math.PI) / 180)

  if (selected) {
    context.strokeStyle = '#1f7a76'
    context.lineWidth = 0.8
    context.setLineDash([2, 1.5])
    context.strokeRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height)
    context.setLineDash([])
  }

  const rawText = renderText(layer, previewName)
  const sourceLines = rawText.split('\n')
  let fontSize = layer.fontSize
  const maxWidth = layer.width - 4

  if (layer.bind === 'name') {
    while (fontSize > 8) {
      context.font = `700 ${fontSize}px "${layer.font}", "Yu Mincho", serif`
      const widest = Math.max(...sourceLines.map((line) => context.measureText(line).width))
      if (widest <= maxWidth) {
        break
      }
      fontSize -= 1
    }
  }

  context.fillStyle = '#2b2620'
  context.font = `${layer.bind === 'name' ? 700 : 500} ${fontSize}px "${layer.font}", "Yu Mincho", serif`
  context.textBaseline = 'middle'
  context.textAlign = layer.align
  drawRoundedRect(context, -layer.width / 2, -layer.height / 2, layer.width, layer.height, 0)
  context.clip()

  const alignX =
    layer.align === 'left' ? -layer.width / 2 + 2 : layer.align === 'right' ? layer.width / 2 - 2 : 0
  const lineHeight = fontSize * 1.45
  const lines = layer.bind === 'name' ? sourceLines : wrapText(context, rawText, maxWidth)
  const startY = -(lineHeight * (lines.length - 1)) / 2

  lines.forEach((line, index) => {
    context.fillText(line, alignX, startY + index * lineHeight, maxWidth)
  })

  context.restore()
}

function drawImageLayer(
  context: CanvasRenderingContext2D,
  layer: ImageLayer,
  loadedImage: HTMLImageElement | undefined,
  selected: boolean,
) {
  if (!loadedImage) {
    return
  }

  const sx = (layer.crop.x / 100) * loadedImage.naturalWidth
  const sy = (layer.crop.y / 100) * loadedImage.naturalHeight
  const sw = (layer.crop.width / 100) * loadedImage.naturalWidth
  const sh = (layer.crop.height / 100) * loadedImage.naturalHeight

  context.save()
  context.translate(layer.x + layer.width / 2, layer.y + layer.height / 2)
  context.rotate((layer.rotation * Math.PI) / 180)
  context.globalAlpha = layer.opacity ?? 1
  context.filter = `brightness(${100 + layer.adjustments.brightness}%) contrast(${
    100 + layer.adjustments.contrast
  }%)`
  context.drawImage(loadedImage, sx, sy, sw, sh, -layer.width / 2, -layer.height / 2, layer.width, layer.height)
  context.globalAlpha = 1
  context.filter = 'none'

  if (selected) {
    context.strokeStyle = '#1f7a76'
    context.lineWidth = 0.9
    context.setLineDash([2, 1.5])
    context.strokeRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height)
    context.setLineDash([])
    context.fillStyle = '#ffffff'
    context.strokeStyle = '#1f7a76'
    context.fillRect(layer.width / 2 - 4, layer.height / 2 - 4, 8, 8)
    context.strokeRect(layer.width / 2 - 4, layer.height / 2 - 4, 8, 8)
  }

  context.restore()
}

function drawCertificateFrame(context: CanvasRenderingContext2D, page: PageSettings, frameStyle: FrameStyle) {
  const width = page.widthMm
  const height = page.heightMm
  const shortSide = Math.min(width, height)
  const outerMargin = shortSide * 0.052
  const innerMargin = shortSide * 0.077

  context.clearRect(0, 0, width, height)
  context.fillStyle = '#fffdf7'
  context.fillRect(0, 0, width, height)

  if (frameStyle === 'none') {
    return
  }

  if (frameStyle === 'simple') {
    context.strokeStyle = '#3f3f46'
    context.lineWidth = 0.9
    drawRoundedRect(context, outerMargin, outerMargin, width - outerMargin * 2, height - outerMargin * 2, 1.5)
    context.stroke()

    context.strokeStyle = '#aeb4bd'
    context.lineWidth = 0.45
    drawRoundedRect(context, innerMargin, innerMargin, width - innerMargin * 2, height - innerMargin * 2, 1)
    context.stroke()
    return
  }

  if (frameStyle === 'japanese') {
    context.strokeStyle = '#9d2f28'
    context.lineWidth = 1.3
    drawRoundedRect(context, outerMargin, outerMargin, width - outerMargin * 2, height - outerMargin * 2, 3)
    context.stroke()

    context.strokeStyle = '#1f4e79'
    context.lineWidth = 0.7
    drawRoundedRect(context, innerMargin, innerMargin, width - innerMargin * 2, height - innerMargin * 2, 2)
    context.stroke()

    const accentLength = shortSide * 0.036
    const accentOffset = innerMargin + shortSide * 0.018
    context.strokeStyle = '#c79b45'
    context.lineWidth = 0.75
    context.beginPath()
    context.moveTo(accentOffset, accentOffset + accentLength)
    context.lineTo(accentOffset, accentOffset)
    context.lineTo(accentOffset + accentLength, accentOffset)
    context.moveTo(width - accentOffset - accentLength, accentOffset)
    context.lineTo(width - accentOffset, accentOffset)
    context.lineTo(width - accentOffset, accentOffset + accentLength)
    context.moveTo(accentOffset, height - accentOffset - accentLength)
    context.lineTo(accentOffset, height - accentOffset)
    context.lineTo(accentOffset + accentLength, height - accentOffset)
    context.moveTo(width - accentOffset - accentLength, height - accentOffset)
    context.lineTo(width - accentOffset, height - accentOffset)
    context.lineTo(width - accentOffset, height - accentOffset - accentLength)
    context.stroke()
    return
  }

  const gradient = context.createLinearGradient(0, 0, width, height)
  gradient.addColorStop(0, '#b78624')
  gradient.addColorStop(0.5, '#e6d184')
  gradient.addColorStop(1, '#98651c')

  context.strokeStyle = gradient
  context.lineWidth = 1.8
  drawRoundedRect(context, outerMargin, outerMargin, width - outerMargin * 2, height - outerMargin * 2, 4)
  context.stroke()

  context.strokeStyle = '#d8c47a'
  context.lineWidth = 0.8
  drawRoundedRect(context, innerMargin, innerMargin, width - innerMargin * 2, height - innerMargin * 2, 3)
  context.stroke()
}

function drawAlignmentGuides(context: CanvasRenderingContext2D, page: PageSettings, guides: AlignmentGuide[]) {
  if (!guides.length) {
    return
  }

  context.save()
  context.strokeStyle = '#1b8fd8'
  context.lineWidth = 0.45
  context.setLineDash([1.6, 1.6])

  guides.forEach((guide) => {
    context.beginPath()
    if (guide.orientation === 'vertical') {
      context.moveTo(guide.position, 0)
      context.lineTo(guide.position, page.heightMm)
    } else {
      context.moveTo(0, guide.position)
      context.lineTo(page.widthMm, guide.position)
    }
    context.stroke()
  })

  context.restore()
}

function transformPointIntoLayer(pointX: number, pointY: number, layer: CertificateLayer) {
  const centerX = layer.x + layer.width / 2
  const centerY = layer.y + layer.height / 2
  const angle = (-layer.rotation * Math.PI) / 180
  const dx = pointX - centerX
  const dy = pointY - centerY

  return {
    x: dx * Math.cos(angle) - dy * Math.sin(angle) + layer.width / 2,
    y: dx * Math.sin(angle) + dy * Math.cos(angle) + layer.height / 2,
  }
}

function hitLayer(pointX: number, pointY: number, layer: CertificateLayer) {
  const local = transformPointIntoLayer(pointX, pointY, layer)
  return local.x >= 0 && local.x <= layer.width && local.y >= 0 && local.y <= layer.height
}

function isResizeHit(pointX: number, pointY: number, layer: CertificateLayer) {
  const local = transformPointIntoLayer(pointX, pointY, layer)
  return Math.abs(local.x - layer.width) <= 6 && Math.abs(local.y - layer.height) <= 6
}

export function CertificateCanvas({
  layers,
  page,
  frameStyle,
  previewName,
  previewScale,
  selectedLayerId,
  onChangeLayer,
  onSelectLayer,
}: CertificateCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [loadedImages, setLoadedImages] = useState<LoadedImage[]>([])
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([])
  const dragStateRef = useRef<DragState | null>(null)

  const loadedImageMap = useMemo(() => {
    return new Map(loadedImages.map((item) => [item.id, item.image]))
  }, [loadedImages])

  useEffect(() => {
    const imageLayers = layers.filter((layer): layer is ImageLayer => layer.type === 'image')
    let alive = true

    Promise.all(
      imageLayers.map(
        (layer) =>
          new Promise<LoadedImage>((resolve, reject) => {
            const image = new Image()
            image.onload = () => resolve({ id: layer.id, image })
            image.onerror = reject
            image.src = layer.src
          }),
      ),
    )
      .then((images) => {
        if (alive) {
          setLoadedImages(images)
        }
      })
      .catch(() => {
        if (alive) {
          setLoadedImages([])
        }
      })

    return () => {
      alive = false
    }
  }, [layers])

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')

    if (!canvas || !context) {
      return
    }

    canvas.width = page.pixelWidth
    canvas.height = page.pixelHeight

    const pxPerMm = page.pixelWidth / page.widthMm
    context.setTransform(pxPerMm, 0, 0, pxPerMm, 0, 0)
    drawCertificateFrame(context, page, frameStyle)

    const orderedLayers = [...layers].sort((a, b) => a.zIndex - b.zIndex)
    orderedLayers.forEach((layer) => {
      if (layer.type === 'image') {
        drawImageLayer(context, layer, loadedImageMap.get(layer.id), layer.id === selectedLayerId)
      } else {
        drawTextLayer(context, layer, previewName, layer.id === selectedLayerId)
      }
    })
    drawAlignmentGuides(context, page, alignmentGuides)
  }, [alignmentGuides, frameStyle, layers, loadedImageMap, page, previewName, selectedLayerId])

  const displayWidth = Math.round(page.pixelWidth * previewScale)
  const displayHeight = Math.round(page.pixelHeight * previewScale)

  const getCanvasPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current

    if (!canvas) {
      return { x: 0, y: 0 }
    }

    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * page.widthMm,
      y: ((event.clientY - rect.top) / rect.height) * page.heightMm,
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = getCanvasPoint(event)
    const orderedLayers = [...layers].sort((a, b) => b.zIndex - a.zIndex)
    const hit = orderedLayers.find((layer) => hitLayer(point.x, point.y, layer))

    if (!hit) {
      onSelectLayer(null)
      setAlignmentGuides([])
      return
    }

    onSelectLayer(hit.id)
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStateRef.current = {
      id: hit.id,
      mode: isResizeHit(point.x, point.y, hit) ? 'resize' : 'move',
      startX: point.x,
      startY: point.y,
      layerX: hit.x,
      layerY: hit.y,
      layerWidth: hit.width,
      layerHeight: hit.height,
    }
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const dragState = dragStateRef.current

    if (!dragState) {
      return
    }

    const point = getCanvasPoint(event)
    const dx = point.x - dragState.startX
    const dy = point.y - dragState.startY

    if (dragState.mode === 'move') {
      const layer = layers.find((item) => item.id === dragState.id)

      if (!layer) {
        return
      }

      const snapped = snapLayerPosition(layer, dragState.layerX + dx, dragState.layerY + dy, layers, page)
      setAlignmentGuides(snapped.guides)
      onChangeLayer(dragState.id, {
        x: snapped.x,
        y: snapped.y,
      })
      return
    }

    setAlignmentGuides([])
    onChangeLayer(dragState.id, {
      width: clamp(dragState.layerWidth + dx, 12, Math.max(12, page.widthMm - dragState.layerX)),
      height: clamp(dragState.layerHeight + dy, 8, Math.max(8, page.heightMm - dragState.layerY)),
    })
  }

  const stopDragging = (event: React.PointerEvent<HTMLCanvasElement>) => {
    dragStateRef.current = null
    setAlignmentGuides([])

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <section className="preview-panel" aria-label="賞状プレビュー">
      <div className="canvas-ruler canvas-ruler-top" aria-hidden="true">
        <span>{page.widthMm}mm</span>
      </div>
      <div className="canvas-row">
        <div className="canvas-ruler canvas-ruler-side" aria-hidden="true">
          <span>{page.heightMm}mm</span>
        </div>
        <div className="canvas-shell">
          <canvas
            ref={canvasRef}
            className="certificate-canvas"
            style={{ width: displayWidth, height: displayHeight }}
            aria-label={`A4${page.orientation === 'landscape' ? '横' : '縦'}の賞状編集キャンバス`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={stopDragging}
            onPointerCancel={stopDragging}
          />
        </div>
      </div>
    </section>
  )
}
