/* FS62 booth template BOM calculation — ported from rules.js */

export const FRAME_WIDTH_MM = 992
export const FRAME_HEIGHT_MM = 2480
export const FLOOR_HEIGHT_MM = 15
export const TOTAL_HEIGHT_MM = FRAME_HEIGHT_MM + FLOOR_HEIGHT_MM // 2495
export const REAR_PANELS: Record<number, number> = { 3: 2, 4: 3, 5: 4, 6: 5 }

export interface BomConfig {
  width: number      // metres: 3 | 4 | 5 | 6
  depth: number      // metres: 3 | 4
  height: number     // venue height limit in metres (e.g. 2.5)
  wings: 'both' | 'left' | 'right' | 'none'
  outer: boolean     // include outer aisle-side artwork
  rearPanels?: number | null
  stations: number   // 1–6 listening stations
  carpet: 'gray' | 'charcoal' | 'sand'
  category: 'audio' | 'tech' | string
}

export interface BomRow {
  sku: string
  name: string
  spec: string
  qty: number
  unit: string
  group: string
}

export interface BomResult {
  rows: BomRow[]
  heightMm: number
  limitMm: number
  area: number
  prints: number
  printArea: number
  frameCount: number
  rearCount: number
  wingCount: number
  deskCount: number
  errors: string[]
}

const CARPET_NAMES: Record<string, string> = { gray: '灰色', charcoal: '炭灰色', sand: '沙色' }
const SIDE_LABELS: Record<string, string> = { left: '左翼', right: '右翼' }
const DEFAULTS: BomConfig = { width: 6, depth: 3, height: 2.5, wings: 'both', outer: true, stations: 6, category: 'audio', carpet: 'gray' }

function widthText(value: number): string { return String(value).replace(/\.0+$/, '') }

export function calcBom(config: Partial<BomConfig>): BomResult {
  const c: BomConfig = { ...DEFAULTS, ...config }
  const width = Number(c.width)
  const depth = Number(c.depth)
  const limitMm = Math.round(Number(c.height) * 1000)
  const heightMm = TOTAL_HEIGHT_MM
  const errors: string[] = []
  const rows: BomRow[] = []

  if (!(width in REAR_PANELS)) errors.push('请选择 3、4、5 或 6 米宽的展位。')
  if (![3, 4].includes(depth)) errors.push('请选择 3 或 4 米深的展位。')
  if (!Number.isFinite(limitMm) || limitMm <= 0) errors.push('请输入有效的展位限高。')
  else if (limitMm < heightMm) errors.push('含地面总高 2495 mm，超过当前限高 ' + (heightMm - limitMm) + ' mm。请核对场馆限高；如果现场允许，可将限高调至 2.50 m。')

  const seats = Number(c.stations)
  const validSeats = Number.isInteger(seats) && seats >= 1 && seats <= 6
  if (!validSeats) errors.push('本样板支持 1 至 6 个体验位。')
  if (width === 3 && seats > 3) errors.push('3 米正面的样板放一张试听台。请选择 1 至 3 个试听位，或加宽展位。')
  const stations = validSeats ? seats : 0
  const sides = c.wings === 'both' ? ['left', 'right'] : c.wings === 'none' ? [] : ([c.wings] as string[]).filter(s => s in SIDE_LABELS)
  if (!['both', 'left', 'right', 'none'].includes(c.wings)) errors.push('请重新选择侧墙布局。')
  const maximumPanels = REAR_PANELS[width] ?? 0
  const requestedPanels = c.rearPanels == null ? maximumPanels : Number(c.rearPanels)
  const validPanels = Number.isInteger(requestedPanels) && requestedPanels >= 2 && requestedPanels <= maximumPanels
  if (c.rearPanels != null && !validPanels) errors.push('后墙片数超出当前展位支持的范围。')
  const panelCount = validPanels ? requestedPanels : maximumPanels
  const frameCount = panelCount + sides.length
  const clips = sides.length * (Math.floor(FRAME_HEIGHT_MM / 500) + 1)
  const area = [width, depth].every(n => Number.isFinite(n) && n > 0) ? Number((width * depth).toFixed(4)) : 0
  const unitArea = (w: number, h: number) => w * h / 1_000_000
  const dim = (w: number, h: number) => w + ' × ' + h + ' mm'
  const add = (group: string, sku: string, name: string, spec: string, qty: number, unit: string) => {
    if (qty > 0) rows.push({ sku, name, spec, qty, unit, group })
  }

  const structure = '墙体与配件'
  add(structure, 'FS62-992x2480', '带孔直框', dim(FRAME_WIDTH_MM, FRAME_HEIGHT_MM) + '，后墙 ' + panelCount + ' 片，侧墙 ' + sides.length + ' 片', frameCount, '片')
  add(structure, 'W3094', '转角立柱', '下料长 2460 mm，截面 62 × 62 mm', sides.length, '根')
  add(structure, 'FS62-AC0031', '立柱封盖', '每根立柱上下各装 1 个', sides.length * 2, '个')
  add(structure, 'FS62-AC0001', '大螺栓组合件', '每道后墙直框竖缝 3 套', Math.max(panelCount - 1, 0) * 3, '套')
  add(structure, 'FS62-AC0027', '立柱连接大螺丝', '每根立柱连接两面墙，每面 3 个', sides.length * 6, '个')
  add(structure, 'W3092', '62 布框封盖', '长 2480 mm，遮挡朝入口的侧墙端孔', sides.length, '条')
  add(structure, 'FS62-AC0023', '62 封盖塑料卡件', '每条封盖 5 个，按长度折算', clips, '个')

  let prints = 0
  let printArea = 0
  const addGraphic = (name: string, w: number) => {
    prints++
    printArea += unitArea(w, FRAME_HEIGHT_MM)
    add('布画面', 'MCZ-02', name, dim(w, FRAME_HEIGHT_MM) + '，成品净尺寸', 1, '张')
  }
  if (panelCount) addGraphic('后墙通幅画面', panelCount * FRAME_WIDTH_MM)
  for (const side of sides) addGraphic((SIDE_LABELS[side] ?? side) + '内侧画面', FRAME_WIDTH_MM)
  if (c.outer) {
    for (const side of sides) addGraphic((SIDE_LABELS[side] ?? side) + '外侧画面', FRAME_WIDTH_MM + 58)
  }
  printArea = Number(printArea.toFixed(5))
  const deskCount = Math.ceil(stations / 3)
  const group = '地面与陈列'
  const audio = c.category === 'audio'
  const itemName = audio ? '展示耳机' : c.category === 'tech' ? '展示用电子产品' : '展示样品'
  add(group, '', '展位地面', dim(width * 1000, depth * 1000) + '，含饰面总厚 15 mm', 1, '套')
  add(group, '', (CARPET_NAMES[c.carpet] ?? '灰色') + '植绒地毯', '净铺设面积，裁切损耗另计', area, 'm²')
  add(group, '', audio ? '试听展示台' : '体验展示台', '1556 × 560 × 938 mm，每台最多 3 个体验位', deskCount, '张')
  add(group, '', '咨询 / 主推样品台', '1200 × 480 × 960 mm', 1, '张')
  if (audio) add(group, '', '耳机展示支架', '体验位与主推位各 1 套', stations + 1, '套')
  add(group, '', '展示托盘', '300 × 290 × 28 mm', stations + 1, '个')
  add(group, '', itemName, stations + ' 个体验位，另设 1 个主推样品位，实物型号待定', stations + 1, audio ? '副' : '件')

  return { rows, heightMm, limitMm, area, prints, printArea, frameCount, rearCount: panelCount, wingCount: sides.length, deskCount, errors }
}


const XML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
const xmlEsc = (v: unknown) => String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g, c => XML_ESCAPE[c] ?? c)

const PROLOG = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let v = n
  for (let bit = 0; bit < 8; bit++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1
  return v >>> 0
})

function makeZip(files: Record<string, string>): Blob {
  const enc = new TextEncoder()
  const body: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0, directoryLength = 0
  const header = (length: number) => {
    const data = new Uint8Array(length)
    const v = new DataView(data.buffer)
    return { data, short: (at: number, n: number) => v.setUint16(at, n, true), long: (at: number, n: number) => v.setUint32(at, n, true) }
  }
  for (const [filename, source] of Object.entries(files)) {
    const name = enc.encode(filename), bytes = enc.encode(PROLOG + source)
    let crc = 0xffffffff
    for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 255] ?? 0) ^ (crc >>> 8)
    crc = (crc ^ 0xffffffff) >>> 0
    const local = header(30)
    local.long(0, 0x04034b50); local.short(4, 20); local.short(12, 33); local.long(14, crc)
    local.long(18, bytes.length); local.long(22, bytes.length); local.short(26, name.length)
    body.push(local.data, name, bytes)
    const central = header(46)
    central.long(0, 0x02014b50); central.short(4, 20); central.short(6, 20); central.short(14, 33)
    central.long(16, crc); central.long(20, bytes.length); central.long(24, bytes.length)
    central.short(28, name.length); central.long(42, offset)
    directory.push(central.data, name)
    offset += 30 + name.length + bytes.length
    directoryLength += 46 + name.length
  }
  const count = Object.keys(files).length
  const end = header(22)
  end.long(0, 0x06054b50); end.short(8, count); end.short(10, count)
  end.long(12, directoryLength); end.long(16, offset)
  return new Blob([...body.map(a => a.buffer as ArrayBuffer), ...directory.map(a => a.buffer as ArrayBuffer), end.data.buffer as ArrayBuffer], { type: XLSX_MIME })
}

function materialWorkbook(title: string, summary: string, rows: BomRow[], notes: string[]): Blob {
  const sheetRows: string[] = []
  const merges: string[] = []
  const addRow = (values: (string | number)[], style = 0, height = 26, merged = false) => {
    const idx = sheetRows.length + 1
    const cells = values.map((v, i) => {
      const addr = 'ABCDEFGH'[i] + idx
      if (typeof v === 'number') return '<c r="' + addr + '" s="' + style + '"><v>' + v + '</v></c>'
      return '<c r="' + addr + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>'
    }).join('')
    sheetRows.push('<row r="' + idx + '" ht="' + height + '" customHeight="1">' + cells + '</row>')
    if (merged) merges.push('A' + idx + ':F' + idx)
  }
  addRow([title], 1, 34, true)
  addRow([summary], 3, 28, true)
  addRow(['料号', '物料名称', '尺寸与安装说明', '数量', '单位', '分类'], 2)
  for (const item of rows) addRow([item.sku, item.name, item.spec, item.qty, item.unit, item.group], 0, 32)
  for (const note of notes) addRow([note], 3, 28, true)
  const sheet = '<worksheet xmlns="' + NS + '"><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
    [22, 42, 60, 10, 10, 18].map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') +
    '</cols><sheetData>' + sheetRows.join('') + '</sheetData><mergeCells count="' + merges.length + '">' +
    merges.map(ref => '<mergeCell ref="' + ref + '"/>').join('') + '</mergeCells></worksheet>'
  const styleXml = '<styleSheet xmlns="' + NS + '"><fonts count="3"><font><sz val="11"/><color rgb="FF232B22"/><name val="Microsoft YaHei"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FF18231B"/><name val="Microsoft YaHei"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    ['FF23342F', 'FFE5EDBD', 'FFF0F3EC'].map(color => '<fill><patternFill patternType="solid"><fgColor rgb="' + color + '"/><bgColor indexed="64"/></patternFill></fill>').join('') +
    '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">' +
    [[0, 0], [1, 2], [2, 3], [0, 4]].map(([f, b]) => '<xf numFmtId="0" fontId="' + f + '" fillId="' + b + '" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>').join('') +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  const rel = (id: number, type: string, target: string) => '<Relationship Id="rId' + id + '" Type="' + OFFICE_RELS + '/' + type + '" Target="' + target + '"/>'
  const rels = (...entries: string[]) => '<Relationships xmlns="' + PKG_RELS + '">' + entries.join('') + '</Relationships>'
  return makeZip({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + XLSX_MIME + '.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': rels(rel(1, 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': '<workbook xmlns="' + NS + '" xmlns:r="' + OFFICE_RELS + '"><sheets><sheet name="物料清单" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': rels(rel(1, 'worksheet', 'worksheets/sheet1.xml'), rel(2, 'styles', 'styles.xml')),
    'xl/styles.xml': styleXml,
    'xl/worksheets/sheet1.xml': sheet,
  })
}

function triggerDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  const filename = name.replace(/\.xlsx$/i, '').replace(/[<>:"/\\|?*]/g, '_').trim() || 'FS62_展台物料清单'
  a.download = filename + '.xlsx'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function downloadBomXlsx(config: Partial<BomConfig>, result?: BomResult, name?: string): void {
  const r = result ?? calcBom(config)
  if (r.errors.length) throw new Error(r.errors[0])
  const c: BomConfig = { ...DEFAULTS, ...config }
  const title = String(name || 'FS62 展台').replace(/\.xlsx$/i, '') + '  ·  物料清单'
  const summary = widthText(c.width) + ' × ' + widthText(c.depth) + ' m 展位　｜　含地总高 ' + r.heightMm + ' mm　｜　面积 ' + r.area + ' m²'
  const notes = [
    '画面 ' + r.prints + ' 张，成品净面积 ' + r.printArea.toFixed(2) + ' m²　｜　地毯净面积 ' + r.area + ' m²',
    '本清单用于方案沟通。布面与地毯的裁切损耗、现场固定、供电及布线另计。',
  ]
  const blob = materialWorkbook(title, summary, r.rows, notes)
  triggerDownload(blob, name ?? 'FS62_展台物料清单')
}
