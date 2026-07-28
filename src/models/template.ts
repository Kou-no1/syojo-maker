export type PageOrientation = 'portrait' | 'landscape'
export type PageSize = 'A4'
export type FrameStyle = 'gold' | 'simple' | 'japanese' | 'none'
export type LayerRole =
  | 'background'
  | 'decorativeImage'
  | 'recipientName'
  | 'body'
  | 'issuer'
  | 'issueDate'
  | 'schoolName'
  | 'teacherName'
  | 'freeText'

export interface PageSettings {
  size: PageSize
  orientation: PageOrientation
  dpi: number
  widthMm: number
  heightMm: number
  pixelWidth: number
  pixelHeight: number
}

export interface BaseLayer {
  id: string
  role: LayerRole
  label: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  zIndex: number
}

export interface ImageLayer extends BaseLayer {
  type: 'image'
  src: string
  fileName: string
  opacity: number
  crop: {
    x: number
    y: number
    width: number
    height: number
  }
  adjustments: {
    brightness: number
    contrast: number
  }
}

export interface TextLayer extends BaseLayer {
  type: 'text'
  bind?: 'name'
  text: string
  template?: string
  font: string
  fontSize: number
  align: 'left' | 'center' | 'right'
}

export type CertificateLayer = ImageLayer | TextLayer

export interface RosterData {
  fileName: string
  columns: string[]
  rows: Record<string, string>[]
  nameColumn: string
}

export interface CertificateTemplate {
  id: string
  name: string
  description: string
}

interface TemplatePreset extends CertificateTemplate {
  title: string
  nameTemplate: string
  body: string
  schoolName: string
  teacherName: string
}

export const A4_DPI = 300

export const A4_SIZE_MM = {
  portrait: {
    width: 210,
    height: 297,
  },
  landscape: {
    width: 297,
    height: 210,
  },
} as const satisfies Record<PageOrientation, { width: number; height: number }>

const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: 'standard',
    name: '表彰状',
    description: '学習や生活全般のがんばりを伝える標準テンプレート',
    title: '表彰状',
    nameTemplate: '{{name}} さん',
    body: 'あなたは日々の学習と生活にまじめに取り組み\n友だちと協力しながらすばらしい成長を見せました\nよってここにその努力を表彰します',
    schoolName: '〇〇小学校',
    teacherName: '担任　〇〇 〇〇',
  },
  {
    id: 'effort',
    name: 'がんばり賞',
    description: '努力や継続をほめたい場面に使いやすいテンプレート',
    title: 'がんばり賞',
    nameTemplate: '{{name}} さん',
    body: 'あなたは目標に向かってこつこつ努力を続け\n最後まであきらめずに取り組むことができました\nそのがんばりをたたえここに賞します',
    schoolName: '〇〇小学校',
    teacherName: '担任　〇〇 〇〇',
  },
  {
    id: 'reading',
    name: '読書賞',
    description: '読書活動や図書イベントの表彰向けテンプレート',
    title: '読書賞',
    nameTemplate: '{{name}} さん',
    body: 'あなたはたくさんの本に親しみ\n物語や知識の世界を広げることができました\nその読書への取り組みをここに賞します',
    schoolName: '〇〇小学校',
    teacherName: '担任　〇〇 〇〇',
  },
  {
    id: 'friendship',
    name: 'なかよし賞',
    description: '友だちへの思いやりや協力を表彰するテンプレート',
    title: 'なかよし賞',
    nameTemplate: '{{name}} さん',
    body: 'あなたは友だちの気持ちを大切にし\nあたたかい声かけと協力でクラスを明るくしました\nそのやさしさをたたえここに賞します',
    schoolName: '〇〇小学校',
    teacherName: '担任　〇〇 〇〇',
  },
]

export const CERTIFICATE_TEMPLATES: CertificateTemplate[] = TEMPLATE_PRESETS.map(({ id, name, description }) => ({
  id,
  name,
  description,
}))

export function mmToPixels(mm: number, dpi = A4_DPI) {
  return Math.round((mm / 25.4) * dpi)
}

export function getPageSettings(orientation: PageOrientation): PageSettings {
  const size = A4_SIZE_MM[orientation]

  return {
    size: 'A4',
    orientation,
    dpi: A4_DPI,
    widthMm: size.width,
    heightMm: size.height,
    pixelWidth: mmToPixels(size.width),
    pixelHeight: mmToPixels(size.height),
  }
}

function formatIssueDate(date = new Date()) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

export function createDefaultLayers(page: PageSettings, templateId = 'standard'): CertificateLayer[] {
  const pageWidth = page.widthMm
  const pageHeight = page.heightMm
  const preset = TEMPLATE_PRESETS.find((template) => template.id === templateId) ?? TEMPLATE_PRESETS[0]

  return [
    {
      id: 'text-title',
      type: 'text',
      role: 'body',
      label: '表題',
      x: pageWidth * 0.35,
      y: pageHeight * 0.13,
      width: pageWidth * 0.3,
      height: pageHeight * 0.1,
      rotation: 0,
      zIndex: 10,
      font: 'Yu Mincho',
      fontSize: 34,
      align: 'center',
      text: preset.title,
    },
    {
      id: 'text-name',
      type: 'text',
      role: 'recipientName',
      label: '氏名欄',
      x: pageWidth * 0.27,
      y: pageHeight * 0.34,
      width: pageWidth * 0.46,
      height: pageHeight * 0.12,
      rotation: 0,
      zIndex: 20,
      font: 'Yu Mincho',
      fontSize: 28,
      align: 'center',
      bind: 'name',
      template: preset.nameTemplate,
      text: preset.nameTemplate,
    },
    {
      id: 'text-body',
      type: 'text',
      role: 'body',
      label: '本文',
      x: pageWidth * 0.2,
      y: pageHeight * 0.52,
      width: pageWidth * 0.6,
      height: pageHeight * 0.16,
      rotation: 0,
      zIndex: 30,
      font: 'Yu Mincho',
      fontSize: 13,
      align: 'center',
      text: preset.body,
    },
    {
      id: 'text-date',
      type: 'text',
      role: 'issueDate',
      label: '発行日',
      x: pageWidth * 0.63,
      y: pageHeight * 0.71,
      width: pageWidth * 0.25,
      height: pageHeight * 0.05,
      rotation: 0,
      zIndex: 40,
      font: 'Yu Mincho',
      fontSize: 14,
      align: 'left',
      text: formatIssueDate(),
    },
    {
      id: 'text-school',
      type: 'text',
      role: 'schoolName',
      label: '学校名',
      x: pageWidth * 0.63,
      y: pageHeight * 0.77,
      width: pageWidth * 0.25,
      height: pageHeight * 0.05,
      rotation: 0,
      zIndex: 50,
      font: 'Yu Mincho',
      fontSize: 14,
      align: 'left',
      text: preset.schoolName,
    },
    {
      id: 'text-teacher',
      type: 'text',
      role: 'teacherName',
      label: '担任名',
      x: pageWidth * 0.63,
      y: pageHeight * 0.83,
      width: pageWidth * 0.25,
      height: pageHeight * 0.05,
      rotation: 0,
      zIndex: 60,
      font: 'Yu Mincho',
      fontSize: 14,
      align: 'left',
      text: preset.teacherName,
    },
  ]
}
