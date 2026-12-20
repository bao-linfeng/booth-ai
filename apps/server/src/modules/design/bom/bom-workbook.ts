import ExcelJS from 'exceljs';
import type { DesignBom } from './types.js';
import type { DesignLayout } from '../layouts/types.js';

export const DESIGN_BOM_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function designBomWorkbook(
  name: string,
  layout: DesignLayout,
  bom: DesignBom,
  version?: { designId: string; revision: number },
) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('方案清单', { views: [{ state: 'frozen', ySplit: 4, showGridLines: false }] });
  sheet.columns = [24, 34, 42, 10, 10, 18, 54].map(width => ({ width }));
  const banner = (line: string, height: number) => {
    const row = sheet.addRow([line]);
    sheet.mergeCells(row.number, 1, row.number, 7);
    row.height = height;
    row.alignment = { vertical: 'middle', wrapText: true };
    return row.getCell(1);
  };
  const title = banner(`${name} · 方案清单`, 32);
  title.font = { bold: true, size: 16, color: { argb: 'FFFFFFFF' } };
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF23342F' } };
  banner(`${layout.width} × ${layout.depth} mm · 限高 ${layout.height} mm · 含地总高 ${bom.heightMm} mm · 地毯净面积 ${bom.area} m²`, 26);
  banner(`${version ? `方案 ${version.designId} · 版本 ${version.revision}` : '预览版本（未归档）'} · 规则 v${bom.ruleVersion}`, 24);
  const header = sheet.addRow(['料号', '物料名称', '规格', '数量', '单位', '分类', '使用位置']);
  header.font = { bold: true };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5EDBD' } };
  for (const row of bom.rows) {
    const item = sheet.addRow([row.sku, row.name, row.spec, row.qty, row.unit, row.group, row.location]);
    item.alignment = { vertical: 'middle', wrapText: true };
    item.height = Math.min(400, Math.max(23, 15 * Math.ceil(row.location.length / 25)));
    item.getCell(4).numFmt = '0.###';
  }
  sheet.autoFilter = { from: 'A4', to: `G${4 + bom.rows.length}` };
  banner('待核对项目', 24).font = { bold: true };
  for (const note of bom.notes) banner(note, 28);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
