import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { CertificateCanvas } from './components/Canvas/CertificateCanvas'
import {
  CERTIFICATE_TEMPLATES,
  createDefaultLayers,
  getPageSettings,
  type CertificateLayer,
  type FrameStyle,
  type ImageLayer,
  type PageOrientation,
  type PageSettings,
  type RosterData,
  type TextLayer,
} from './models/template'

const FONT_OPTIONS = ['Yu Mincho', 'Yu Gothic', 'Noto Serif JP', 'Noto Sans JP', 'serif', 'sans-serif']
const FRAME_OPTIONS: { id: FrameStyle; label: string; description: string }[] = [
  { id: 'gold', label: '金色の装飾枠', description: '標準の賞状らしい二重枠' },
  { id: 'simple', label: 'シンプル線枠', description: '印刷しやすい細線の枠' },
  { id: 'japanese', label: '和風の枠', description: '落ち着いた朱色と藍色の枠' },
  { id: 'none', label: '枠線なし', description: '背景画像や台紙素材を使う場合' },
]
const TEXT_ALIGN_OPTIONS: { id: TextLayer['align']; label: string }[] = [
  { id: 'left', label: '左' },
  { id: 'center', label: '中央' },
  { id: 'right', label: '右' },
]
const MIN_LAYER_WIDTH_MM = 12
const MIN_LAYER_HEIGHT_MM = 8

interface LoadedImageFile {
  file: File
  src: string
  image: HTMLImageElement
}

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function clampNumber(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function finiteOrFallback(value: number | undefined, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function constrainLayerGeometry(layer: CertificateLayer, patch: Partial<CertificateLayer>, page: PageSettings) {
  const next = { ...layer, ...patch } as CertificateLayer
  const width = clampNumber(finiteOrFallback(next.width, layer.width), MIN_LAYER_WIDTH_MM, page.widthMm)
  const height = clampNumber(finiteOrFallback(next.height, layer.height), MIN_LAYER_HEIGHT_MM, page.heightMm)
  const x = clampNumber(finiteOrFallback(next.x, layer.x), 0, Math.max(0, page.widthMm - width))
  const y = clampNumber(finiteOrFallback(next.y, layer.y), 0, Math.max(0, page.heightMm - height))

  return { ...next, x, y, width, height } as CertificateLayer
}

async function readImageFile(fileList: FileList | null): Promise<LoadedImageFile | null> {
  const file = fileList?.[0]

  if (!file || !/^image\/(jpeg|png)$/.test(file.type)) {
    return null
  }

  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = reject
    element.src = src
  })

  return { file, src, image }
}

function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]

    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
      continue
    }

    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(cell.trim())
      cell = ''
    } else if (char === '\n') {
      row.push(cell.trim())
      rows.push(row)
      row = []
      cell = ''
    } else if (char !== '\r') {
      cell += char
    }
  }

  row.push(cell.trim())
  rows.push(row)

  return rows.filter((line) => line.some((value) => value.length > 0))
}

function decodeCsv(buffer: ArrayBuffer) {
  const decoders = [
    () => new TextDecoder('utf-8', { fatal: true }).decode(buffer),
    () => new TextDecoder('shift_jis').decode(buffer),
  ]

  for (const decode of decoders) {
    try {
      return decode()
    } catch {
      // Try the next decoder.
    }
  }

  return new TextDecoder().decode(buffer)
}

function tableToRoster(fileName: string, table: string[][]): RosterData {
  const columns = (table[0] ?? []).map((column, index) => column || `列${index + 1}`)
  const rows = table.slice(1).map((line) =>
    Object.fromEntries(columns.map((column, index) => [column, line[index] ?? ''])),
  )
  const guessedColumn = columns.find((column) => /氏名|名前|name/i.test(column)) ?? columns[0] ?? ''

  return {
    fileName,
    columns,
    rows,
    nameColumn: guessedColumn,
  }
}

async function readRosterFile(file: File): Promise<RosterData> {
  const buffer = await file.arrayBuffer()
  const lowerName = file.name.toLowerCase()

  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    const sheetJsUrl = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs'
    const xlsx = (await import(
      /* @vite-ignore */ sheetJsUrl
    )) as {
      read: (data: ArrayBuffer, options: { type: 'array' }) => {
        SheetNames: string[]
        Sheets: Record<string, unknown>
      }
      utils: {
        sheet_to_json: (sheet: unknown, options: { header: 1; defval: string }) => string[][]
      }
    }
    const workbook = xlsx.read(buffer, { type: 'array' })
    const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
    return tableToRoster(file.name, xlsx.utils.sheet_to_json(firstSheet, { header: 1, defval: '' }))
  }

  return tableToRoster(file.name, parseCsv(decodeCsv(buffer)))
}

function selectedTextLayer(layer: CertificateLayer | undefined): TextLayer | undefined {
  return layer?.type === 'text' ? layer : undefined
}

function selectedImageLayer(layer: CertificateLayer | undefined): ImageLayer | undefined {
  return layer?.type === 'image' ? layer : undefined
}

function App() {
  const [orientation, setOrientation] = useState<PageOrientation>('landscape')
  const page = useMemo(() => getPageSettings(orientation), [orientation])
  const [selectedTemplateId, setSelectedTemplateId] = useState(CERTIFICATE_TEMPLATES[0].id)
  const [frameStyle, setFrameStyle] = useState<FrameStyle>('gold')
  const [layers, setLayers] = useState<CertificateLayer[]>(() => createDefaultLayers(getPageSettings('landscape')))
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>('text-name')
  const [previewScale, setPreviewScale] = useState(0.18)
  const [roster, setRoster] = useState<RosterData | null>(null)
  const [rosterIndex, setRosterIndex] = useState(0)
  const [rosterMessage, setRosterMessage] = useState('CSVまたはExcelを読み込むと氏名差し込みが使えます。')
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const backgroundInputRef = useRef<HTMLInputElement | null>(null)
  const rosterInputRef = useRef<HTMLInputElement | null>(null)

  const selectedLayer = layers.find((layer) => layer.id === selectedLayerId)
  const textLayer = selectedTextLayer(selectedLayer)
  const imageLayer = selectedImageLayer(selectedLayer)
  const names = useMemo(() => {
    if (!roster?.nameColumn) {
      return []
    }

    return roster.rows.map((row) => row[roster.nameColumn]?.trim() ?? '').filter(Boolean)
  }, [roster])
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>()
    names.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1))
    return [...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name)
  }, [names])
  const previewName = names[rosterIndex] ?? '佐藤　花子'

  const updateLayer = (id: string, patch: Partial<CertificateLayer>) => {
    setLayers((current) =>
      current.map((layer) => (layer.id === id ? constrainLayerGeometry(layer, patch, page) : layer)),
    )
  }

  useEffect(() => {
    setLayers((current) => current.map((layer) => constrainLayerGeometry(layer, {}, page)))
  }, [page])

  const updateTextLayer = (id: string, patch: Partial<TextLayer>) => {
    setLayers((current) =>
      current.map((layer) => (layer.id === id && layer.type === 'text' ? { ...layer, ...patch } : layer)),
    )
  }

  const updateImageLayer = (id: string, patch: Partial<ImageLayer>) => {
    setLayers((current) =>
      current.map((layer) => (layer.id === id && layer.type === 'image' ? { ...layer, ...patch } : layer)),
    )
  }

  const setLayerRotation = (id: string, rotation: number) => {
    updateLayer(id, { rotation: Math.max(-180, Math.min(180, Math.round(rotation))) })
  }

  const setTextFontSize = (id: string, fontSize: number) => {
    updateTextLayer(id, { fontSize: Math.max(8, Math.min(56, Math.round(fontSize))) })
  }

  const normalizeLayerOrder = (orderedLayers: CertificateLayer[]) =>
    orderedLayers.map((layer, index) => ({ ...layer, zIndex: (index + 1) * 10 }) as CertificateLayer)

  const moveSelectedLayer = (direction: 'front' | 'forward' | 'backward' | 'back') => {
    if (!selectedLayerId) {
      return
    }

    setLayers((current) => {
      const ordered = [...current].sort((a, b) => a.zIndex - b.zIndex)
      const currentIndex = ordered.findIndex((layer) => layer.id === selectedLayerId)

      if (currentIndex < 0) {
        return current
      }

      const [target] = ordered.splice(currentIndex, 1)
      const nextIndex =
        direction === 'front'
          ? ordered.length
          : direction === 'back'
            ? 0
            : direction === 'forward'
              ? Math.min(ordered.length, currentIndex + 1)
              : Math.max(0, currentIndex - 1)

      ordered.splice(nextIndex, 0, target)
      return normalizeLayerOrder(ordered)
    })
  }

  const applyTemplate = (templateId: string) => {
    const confirmed = window.confirm('テンプレートを切り替えると、現在のレイヤー配置を新しい初期配置で置き換えます。')

    if (!confirmed) {
      return
    }

    setSelectedTemplateId(templateId)
    setLayers(createDefaultLayers(page, templateId))
    setSelectedLayerId('text-name')
  }

  const changeOrientation = (nextOrientation: PageOrientation) => {
    if (nextOrientation === orientation) {
      return
    }

    const confirmed = window.confirm(
      '用紙の向きを変更します。現在の配置はそのまま残るため、必要に応じて位置を調整してください。',
    )

    if (confirmed) {
      setOrientation(nextOrientation)
    }
  }

  const addTextLayer = () => {
    const id = createId('text')
    const maxZ = Math.max(...layers.map((layer) => layer.zIndex), 0)
    const nextLayer: TextLayer = {
      id,
      type: 'text',
      role: 'freeText',
      label: '追加テキスト',
      x: page.widthMm * 0.35,
      y: page.heightMm * 0.44,
      width: page.widthMm * 0.3,
      height: page.heightMm * 0.08,
      rotation: 0,
      zIndex: maxZ + 10,
      font: 'Yu Mincho',
      fontSize: 16,
      align: 'center',
      text: '追加テキスト',
    }
    setLayers((current) => [...current, nextLayer])
    setSelectedLayerId(id)
  }

  const deleteSelectedLayer = () => {
    if (!selectedLayerId) {
      return
    }

    setLayers((current) => current.filter((layer) => layer.id !== selectedLayerId))
    setSelectedLayerId(null)
  }

  const handleImageUpload = async (fileList: FileList | null) => {
    const loaded = await readImageFile(fileList)

    if (!loaded) {
      return
    }

    const id = createId('image')
    const maxZ = Math.max(...layers.map((layer) => layer.zIndex), 0)
    const aspect = loaded.image.naturalWidth / loaded.image.naturalHeight
    const width = Math.min(page.widthMm * 0.42, 95)
    const nextLayer: ImageLayer = {
      id,
      type: 'image',
      role: 'decorativeImage',
      label: loaded.file.name,
      fileName: loaded.file.name,
      src: loaded.src,
      x: page.widthMm * 0.12,
      y: page.heightMm * 0.2,
      width,
      height: width / aspect,
      rotation: 0,
      zIndex: maxZ + 10,
      opacity: 1,
      crop: { x: 0, y: 0, width: 100, height: 100 },
      adjustments: { brightness: 0, contrast: 0 },
    }

    setLayers((current) => [...current, nextLayer])
    setSelectedLayerId(id)
  }

  const handleBackgroundUpload = async (fileList: FileList | null) => {
    const loaded = await readImageFile(fileList)

    if (!loaded) {
      return
    }

    const existingBackground = layers.find(
      (layer): layer is ImageLayer => layer.type === 'image' && layer.role === 'background',
    )
    const id = existingBackground?.id ?? createId('background')
    const nextLayer: ImageLayer = {
      id,
      type: 'image',
      role: 'background',
      label: '背景画像',
      fileName: loaded.file.name,
      src: loaded.src,
      x: existingBackground?.x ?? 0,
      y: existingBackground?.y ?? 0,
      width: existingBackground?.width ?? page.widthMm,
      height: existingBackground?.height ?? page.heightMm,
      rotation: existingBackground?.rotation ?? 0,
      zIndex: 0,
      opacity: existingBackground?.opacity ?? 1,
      crop: existingBackground?.crop ?? { x: 0, y: 0, width: 100, height: 100 },
      adjustments: existingBackground?.adjustments ?? { brightness: 0, contrast: 0 },
    }

    setLayers((current) => normalizeLayerOrder([nextLayer, ...current.filter((layer) => layer.id !== id)]))
    setSelectedLayerId(id)
  }

  const handleRosterUpload = async (fileList: FileList | null) => {
    const file = fileList?.[0]

    if (!file) {
      return
    }

    try {
      const nextRoster = await readRosterFile(file)
      setRoster(nextRoster)
      setRosterIndex(0)
      setRosterMessage(`${nextRoster.fileName} を読み込みました。${nextRoster.rows.length}件の行があります。`)
    } catch (error) {
      setRosterMessage(
        `名簿の読み込みに失敗しました。CSVはUTF-8/Shift_JIS、Excelはxlsx形式を確認してください。${String(error)}`,
      )
    }
  }

  const changeNameColumn = (column: string) => {
    if (!roster) {
      return
    }
    setRoster({ ...roster, nameColumn: column })
    setRosterIndex(0)
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="app-kicker">Certificate Generator</p>
          <h1>賞状ジェネレーター</h1>
        </div>
        <div className="local-badge" aria-label="処理方式">
          <span className="local-badge-dot" aria-hidden="true" />
          ブラウザ内処理
        </div>
      </header>

      <div className="workspace">
        <aside className="side-panel tool-panel" aria-label="ツール">
          <section className="panel-section">
            <div className="panel-heading">
              <p className="section-label">用紙</p>
              <strong>A4</strong>
            </div>
            <div className="segmented-control" role="group" aria-label="用紙の向き">
              <button
                type="button"
                className={orientation === 'portrait' ? 'selected' : ''}
                aria-pressed={orientation === 'portrait'}
                onClick={() => changeOrientation('portrait')}
              >
                <span className="paper-icon portrait" aria-hidden="true" />
                縦
              </button>
              <button
                type="button"
                className={orientation === 'landscape' ? 'selected' : ''}
                aria-pressed={orientation === 'landscape'}
                onClick={() => changeOrientation('landscape')}
              >
                <span className="paper-icon landscape" aria-hidden="true" />
                横
              </button>
            </div>
            <dl className="metric-list">
              <div>
                <dt>サイズ</dt>
                <dd>
                  {page.widthMm} x {page.heightMm}mm
                </dd>
              </div>
              <div>
                <dt>解像度</dt>
                <dd>
                  {page.pixelWidth} x {page.pixelHeight}px
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel-section">
            <div className="panel-heading">
              <p className="section-label">テンプレート</p>
              <strong>{CERTIFICATE_TEMPLATES.length}種類</strong>
            </div>
            <div className="template-list">
              {CERTIFICATE_TEMPLATES.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  className={selectedTemplateId === template.id ? 'selected' : ''}
                  aria-pressed={selectedTemplateId === template.id}
                  onClick={() => applyTemplate(template.id)}
                >
                  <strong>{template.name}</strong>
                  <small>{template.description}</small>
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section">
            <div className="panel-heading">
              <p className="section-label">枠線</p>
              <strong>{FRAME_OPTIONS.find((option) => option.id === frameStyle)?.label}</strong>
            </div>
            <div className="frame-style-list">
              {FRAME_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={frameStyle === option.id ? 'selected' : ''}
                  aria-pressed={frameStyle === option.id}
                  onClick={() => setFrameStyle(option.id)}
                >
                  <span className={`frame-swatch ${option.id}`} aria-hidden="true" />
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.description}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="panel-section">
            <p className="section-label">画像</p>
            <input
              ref={imageInputRef}
              className="hidden-input"
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => handleImageUpload(event.target.files)}
            />
            <button className="primary-button" type="button" onClick={() => imageInputRef.current?.click()}>
              画像を追加
            </button>
            <input
              ref={backgroundInputRef}
              className="hidden-input"
              type="file"
              accept="image/png,image/jpeg"
              onChange={(event) => handleBackgroundUpload(event.target.files)}
            />
            <button className="secondary-button" type="button" onClick={() => backgroundInputRef.current?.click()}>
              背景画像を設定
            </button>
          </section>

          <section className="panel-section">
            <p className="section-label">テキスト</p>
            <div className="button-row">
              <button type="button" onClick={addTextLayer}>
                テキスト追加
              </button>
              <button type="button" onClick={deleteSelectedLayer} disabled={!selectedLayerId}>
                削除
              </button>
            </div>
          </section>

          <section className="panel-section">
            <p className="section-label">名簿</p>
            <input
              ref={rosterInputRef}
              className="hidden-input"
              type="file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => handleRosterUpload(event.target.files)}
            />
            <button className="primary-button" type="button" onClick={() => rosterInputRef.current?.click()}>
              CSV/Excelを読み込む
            </button>
            <p className="panel-note">{rosterMessage}</p>
            {roster ? (
              <div className="roster-controls">
                <label>
                  氏名列
                  <select value={roster.nameColumn} onChange={(event) => changeNameColumn(event.target.value)}>
                    {roster.columns.map((column) => (
                      <option key={column} value={column}>
                        {column}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="pager">
                  <button type="button" onClick={() => setRosterIndex(Math.max(0, rosterIndex - 1))}>
                    前へ
                  </button>
                  <span>
                    {Math.min(rosterIndex + 1, Math.max(names.length, 1))} / {names.length || 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRosterIndex(Math.min(Math.max(names.length - 1, 0), rosterIndex + 1))}
                  >
                    次へ
                  </button>
                </div>
                <strong className="current-name">{previewName}</strong>
                {duplicateNames.length > 0 ? (
                  <p className="warning-text">重複: {duplicateNames.slice(0, 3).join('、')}</p>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="panel-section">
            <label className="range-label" htmlFor="preview-scale">
              <span>表示倍率</span>
              <strong>{Math.round(previewScale * 100)}%</strong>
            </label>
            <input
              id="preview-scale"
              type="range"
              min="12"
              max="24"
              value={Math.round(previewScale * 100)}
              onChange={(event) => setPreviewScale(Number(event.target.value) / 100)}
            />
          </section>
        </aside>

        <CertificateCanvas
          layers={layers}
          page={page}
          frameStyle={frameStyle}
          previewName={previewName}
          previewScale={previewScale}
          selectedLayerId={selectedLayerId}
          onChangeLayer={updateLayer}
          onSelectLayer={setSelectedLayerId}
        />

        <aside className="side-panel property-panel" aria-label="プロパティ">
          <section className="panel-section">
            <div className="panel-heading">
              <p className="section-label">レイヤー</p>
              <strong>{layers.length}</strong>
            </div>
            <div className="layer-order-actions" role="group" aria-label="レイヤーの重なり順">
              <button type="button" onClick={() => moveSelectedLayer('front')} disabled={!selectedLayerId}>
                最前面
              </button>
              <button type="button" onClick={() => moveSelectedLayer('forward')} disabled={!selectedLayerId}>
                前面
              </button>
              <button type="button" onClick={() => moveSelectedLayer('backward')} disabled={!selectedLayerId}>
                背面
              </button>
              <button type="button" onClick={() => moveSelectedLayer('back')} disabled={!selectedLayerId}>
                最背面
              </button>
            </div>
            <ol className="layer-list">
              {[...layers]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((layer) => (
                  <li key={layer.id} className={selectedLayerId === layer.id ? 'active' : ''}>
                    <button type="button" onClick={() => setSelectedLayerId(layer.id)}>
                      <span className={`layer-dot ${layer.type}`} aria-hidden="true" />
                      <span>
                        <strong>{layer.label}</strong>
                        <small>
                          {Math.round(layer.x)} / {Math.round(layer.y)}mm
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
            </ol>
          </section>

          {selectedLayer ? (
            <section className="panel-section property-form">
              <div className="panel-heading">
                <p className="section-label">選択中</p>
                <strong>
                  {selectedLayer.type === 'image'
                    ? selectedLayer.role === 'background'
                      ? '背景画像'
                      : '画像'
                    : 'テキスト'}
                </strong>
              </div>

              <label>
                ラベル
                <input
                  value={selectedLayer.label}
                  onChange={(event) => updateLayer(selectedLayer.id, { label: event.target.value })}
                />
              </label>

              <div className="field-grid">
                <label>
                  X
                  <input
                    type="number"
                    min="0"
                    max={Math.max(0, Math.floor(page.widthMm - selectedLayer.width))}
                    step="1"
                    value={Math.round(selectedLayer.x)}
                    onChange={(event) => updateLayer(selectedLayer.id, { x: Number(event.target.value) })}
                  />
                </label>
                <label>
                  Y
                  <input
                    type="number"
                    min="0"
                    max={Math.max(0, Math.floor(page.heightMm - selectedLayer.height))}
                    step="1"
                    value={Math.round(selectedLayer.y)}
                    onChange={(event) => updateLayer(selectedLayer.id, { y: Number(event.target.value) })}
                  />
                </label>
                <label>
                  幅
                  <input
                    type="number"
                    min={MIN_LAYER_WIDTH_MM}
                    max={Math.floor(page.widthMm)}
                    step="1"
                    value={Math.round(selectedLayer.width)}
                    onChange={(event) => updateLayer(selectedLayer.id, { width: Number(event.target.value) })}
                  />
                </label>
                <label>
                  高さ
                  <input
                    type="number"
                    min={MIN_LAYER_HEIGHT_MM}
                    max={Math.floor(page.heightMm)}
                    step="1"
                    value={Math.round(selectedLayer.height)}
                    onChange={(event) => updateLayer(selectedLayer.id, { height: Number(event.target.value) })}
                  />
                </label>
              </div>

              <div className="control-block">
                <label htmlFor="layer-rotation-range">回転</label>
                <input
                  id="layer-rotation-range"
                  type="range"
                  min="-180"
                  max="180"
                  value={selectedLayer.rotation}
                  onChange={(event) => setLayerRotation(selectedLayer.id, Number(event.target.value))}
                />
                <div className="rotation-controls">
                  <button
                    type="button"
                    aria-label="回転を1度戻す"
                    onClick={() => setLayerRotation(selectedLayer.id, selectedLayer.rotation - 1)}
                  >
                    -1°
                  </button>
                  <label>
                    角度
                    <input
                      type="number"
                      min="-180"
                      max="180"
                      step="1"
                      value={selectedLayer.rotation}
                      onChange={(event) => setLayerRotation(selectedLayer.id, Number(event.target.value))}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="回転を1度進める"
                    onClick={() => setLayerRotation(selectedLayer.id, selectedLayer.rotation + 1)}
                  >
                    +1°
                  </button>
                  <button type="button" onClick={() => setLayerRotation(selectedLayer.id, 0)}>
                    0°にリセット
                  </button>
                </div>
              </div>

              {textLayer ? (
                <>
                  <label>
                    文字
                    <textarea
                      rows={textLayer.bind === 'name' ? 2 : 5}
                      value={textLayer.bind === 'name' ? (textLayer.template ?? textLayer.text) : textLayer.text}
                      onChange={(event) =>
                        updateTextLayer(textLayer.id, {
                          [textLayer.bind === 'name' ? 'template' : 'text']: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label>
                    フォント
                    <select
                      value={textLayer.font}
                      onChange={(event) => updateTextLayer(textLayer.id, { font: event.target.value })}
                    >
                      {FONT_OPTIONS.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="control-block">
                    <label htmlFor="text-font-size-range">文字サイズ</label>
                    <input
                      id="text-font-size-range"
                      type="range"
                      min="8"
                      max="56"
                      value={textLayer.fontSize}
                      onChange={(event) => setTextFontSize(textLayer.id, Number(event.target.value))}
                    />
                    <label className="inline-number-field">
                      数値
                      <input
                        type="number"
                        min="8"
                        max="56"
                        step="1"
                        value={textLayer.fontSize}
                        onChange={(event) => setTextFontSize(textLayer.id, Number(event.target.value))}
                      />
                    </label>
                  </div>
                  <div className="control-block">
                    <span className="control-label">文字そろえ</span>
                    <div className="text-align-control" role="group" aria-label="文字そろえ">
                      {TEXT_ALIGN_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          className={textLayer.align === option.id ? 'selected' : ''}
                          aria-pressed={textLayer.align === option.id}
                          onClick={() => updateTextLayer(textLayer.id, { align: option.id })}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}

              {imageLayer ? (
                <>
                  <label>
                    透明度 {Math.round((imageLayer.opacity ?? 1) * 100)}%
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={Math.round((imageLayer.opacity ?? 1) * 100)}
                      onChange={(event) =>
                        updateImageLayer(imageLayer.id, {
                          opacity: Number(event.target.value) / 100,
                        })
                      }
                    />
                  </label>
                  <label>
                    明るさ {imageLayer.adjustments.brightness}
                    <input
                      type="range"
                      min="-60"
                      max="60"
                      value={imageLayer.adjustments.brightness}
                      onChange={(event) =>
                        updateImageLayer(imageLayer.id, {
                          adjustments: { ...imageLayer.adjustments, brightness: Number(event.target.value) },
                        })
                      }
                    />
                  </label>
                  <label>
                    コントラスト {imageLayer.adjustments.contrast}
                    <input
                      type="range"
                      min="-60"
                      max="80"
                      value={imageLayer.adjustments.contrast}
                      onChange={(event) =>
                        updateImageLayer(imageLayer.id, {
                          adjustments: { ...imageLayer.adjustments, contrast: Number(event.target.value) },
                        })
                      }
                    />
                  </label>
                  <div className="field-grid">
                    <label>
                      crop X
                      <input
                        type="number"
                        min="0"
                        max="95"
                        value={imageLayer.crop.x}
                        onChange={(event) =>
                          updateImageLayer(imageLayer.id, {
                            crop: { ...imageLayer.crop, x: Number(event.target.value) },
                          })
                        }
                      />
                    </label>
                    <label>
                      crop Y
                      <input
                        type="number"
                        min="0"
                        max="95"
                        value={imageLayer.crop.y}
                        onChange={(event) =>
                          updateImageLayer(imageLayer.id, {
                            crop: { ...imageLayer.crop, y: Number(event.target.value) },
                          })
                        }
                      />
                    </label>
                    <label>
                      crop W
                      <input
                        type="number"
                        min="5"
                        max="100"
                        value={imageLayer.crop.width}
                        onChange={(event) =>
                          updateImageLayer(imageLayer.id, {
                            crop: { ...imageLayer.crop, width: Number(event.target.value) },
                          })
                        }
                      />
                    </label>
                    <label>
                      crop H
                      <input
                        type="number"
                        min="5"
                        max="100"
                        value={imageLayer.crop.height}
                        onChange={(event) =>
                          updateImageLayer(imageLayer.id, {
                            crop: { ...imageLayer.crop, height: Number(event.target.value) },
                          })
                        }
                      />
                    </label>
                  </div>
                </>
              ) : null}
            </section>
          ) : (
            <section className="panel-section empty-selection">キャンバス上の画像またはテキストを選択してください。</section>
          )}
        </aside>
      </div>
    </main>
  )
}

export default App
