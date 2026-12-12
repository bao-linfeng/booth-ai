/* FS62 booth template. Lengths use millimetres, area uses square metres. */
(() => {
  'use strict';

  const FRAME_WIDTH = 992;
  const FRAME_HEIGHT = 2480;
  const FLOOR_HEIGHT = 15;
  const REAR_PANELS = { 3: 2, 4: 3, 5: 4, 6: 5 };
  const carpetNames = { gray: '灰色', charcoal: '炭灰色', sand: '沙色' };
  const sideLabels = { left: '左翼', right: '右翼' };
  const defaults = { width: 6, depth: 3, height: 2.5, wings: 'both', outer: true, stations: 6, category: 'audio', carpet: 'gray' };
  const widthText = value => String(value).replace(/\.0+$/, '');

  function calc(config = {}) {
    const c = { ...defaults, ...config };
    const width = Number(c.width);
    const depth = Number(c.depth);
    const limitMm = Math.round(Number(c.height) * 1000);
    const heightMm = FRAME_HEIGHT + FLOOR_HEIGHT;
    const errors = [];
    const warnings = [];
    const rows = [];
    if (!Object.hasOwn(REAR_PANELS, width)) errors.push('请选择 3、4、5 或 6 米宽的展位。');
    if (![3, 4].includes(depth)) errors.push('请选择 3 或 4 米深的展位。');
    if (!Number.isFinite(limitMm) || limitMm <= 0) errors.push('请输入有效的展位限高。');
    else if (limitMm < heightMm) {
      errors.push('含地面总高 2495 mm，超过当前限高 ' + (heightMm - limitMm) + ' mm。请核对场馆限高；如果现场允许，可将限高调至 2.50 m。');
    }
    const seats = Number(c.stations);
    const validSeats = Number.isInteger(seats) && seats >= 1 && seats <= 6;
    if (!validSeats) errors.push('本样板支持 1 至 6 个体验位。');
    if (width === 3 && seats > 3) errors.push('3 米正面的样板放一张试听台。请选择 1 至 3 个试听位，或加宽展位。');
    const stations = validSeats ? seats : 0;
    const sides = c.wings === 'both' ? ['left', 'right'] : c.wings === 'none' ? [] : [c.wings].filter(side => side in sideLabels);
    if (!['both','left','right','none'].includes(c.wings)) errors.push('请重新选择侧墙布局。');
    const maximumPanels = REAR_PANELS[width] || 0;
    const requestedPanels = c.rearPanels == null ? maximumPanels : Number(c.rearPanels);
    const validPanels = Number.isInteger(requestedPanels) && requestedPanels >= 2 && requestedPanels <= maximumPanels;
    if (c.rearPanels != null && !validPanels) errors.push('后墙片数超出当前展位支持的范围。');
    const panelCount = validPanels ? requestedPanels : maximumPanels;
    const frameCount = panelCount + sides.length;
    const wallWidthMm = panelCount * FRAME_WIDTH + sides.length * 62;
    const area = [width, depth].every(n => Number.isFinite(n) && n > 0) ? Number((width * depth).toFixed(4)) : 0;
    const clips = sides.length * (Math.floor(FRAME_HEIGHT / 500) + 1);
    const unitArea = (w, h) => w * h / 1000000;
    const x = (w, h) => w + ' × ' + h + ' mm';
    const add = (group, sku, name, spec, qty, unit) => {
      if (qty > 0) rows.push({ sku, name, spec, qty, unit, group });
    };
    const structure = '墙体与配件';
    add(structure,'FS62-992x2480','带孔直框',x(FRAME_WIDTH, FRAME_HEIGHT) + '，后墙 ' + panelCount + ' 片，侧墙 ' + sides.length + ' 片',frameCount,'片');
    add(structure,'W3094','转角立柱','下料长 2460 mm，截面 62 × 62 mm',sides.length,'根');
    add(structure,'FS62-AC0031','立柱封盖','每根立柱上下各装 1 个',sides.length * 2,'个');
    add(structure,'FS62-AC0001','大螺栓组合件','每道后墙直框竖缝 3 套',Math.max(panelCount - 1, 0) * 3,'套');
    add(structure,'FS62-AC0027','立柱连接大螺丝','每根立柱连接两面墙，每面 3 个',sides.length * 6,'个');
    add(structure,'W3092','62 布框封盖','长 2480 mm，遮挡朝入口的侧墙端孔',sides.length,'条');
    add(structure,'FS62-AC0023','62 封盖塑料卡件','每条封盖 5 个，按长度折算',clips,'个');

    let prints = 0;
    let printArea = 0;
    function addGraphic(name,w) {
      prints++;
      printArea += unitArea(w, FRAME_HEIGHT);
      add('布画面', 'MCZ-02', name, x(w, FRAME_HEIGHT) + '，成品净尺寸', 1, '张');
    }
    if (panelCount) addGraphic('后墙通幅画面',panelCount * FRAME_WIDTH);
    for (const side of sides) addGraphic(sideLabels[side] + '内侧画面', FRAME_WIDTH);
    if (c.outer) {
      for (const side of sides) addGraphic(sideLabels[side] + '外侧画面', FRAME_WIDTH + 58);
    }
    printArea = Number(printArea.toFixed(5));
    const deskCount = Math.ceil(stations / 3);
    const group = '地面与陈列';
    const audio = c.category === 'audio';
    const itemName = audio ? '展示耳机' : c.category === 'tech' ? '展示用电子产品' : '展示样品';
    add(group,'','展位地面',x(width * 1000, depth * 1000) + '，含饰面总厚 15 mm',1,'套');
    add(group,'',(carpetNames[c.carpet] || '灰色') + '植绒地毯','净铺设面积，裁切损耗另计',area,'m²');
    add(group,'',audio ? '试听展示台' : '体验展示台','1556 × 560 × 938 mm，每台最多 3 个体验位',deskCount,'张');
    add(group,'','咨询 / 主推样品台','1200 × 480 × 960 mm',1,'张');
    if (audio) add(group,'','耳机展示支架','体验位与主推位各 1 套',stations + 1,'套');
    add(group,'','展示托盘','300 × 290 × 28 mm',stations + 1,'个');
    add(group,'',itemName,stations + ' 个体验位，另设 1 个主推样品位，实物型号待定',stations + 1,audio ? '副' : '件');
    return {
      rows, heightMm, limitMm, area, footprintArea: area, carpet: area, carpetArea: area,
      prints, printArea, graphicArea: printArea, frameCount, clips, wallWidthMm, rearCount: panelCount,
      wingCount: sides.length, deskCount, errors, warnings
    };
  }

  const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
  const prolog = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const officeRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // Emit a standard, uncompressed ZIP container for offline browser downloads.
  const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function zip(files) {
    const enc = new TextEncoder(), body = [], directory = [];
    let offset = 0, directoryLength = 0;
    const header = length => {
      const data = new Uint8Array(length);
      const v = new DataView(data.buffer);
      return { data, short: (at, n) => v.setUint16(at, n, true), long: (at, n) => v.setUint32(at, n, true) };
    };
    for (const [filename, source] of Object.entries(files)) {
      const name = enc.encode(filename), bytes = enc.encode(prolog + source);
      let crc = 0xffffffff;
      for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
      crc = (crc ^ 0xffffffff) >>> 0;
      const local = header(30);
      local.long(0, 0x04034b50); local.short(4, 20); local.short(12, 33); local.long(14, crc);
      local.long(18, bytes.length); local.long(22, bytes.length); local.short(26, name.length);
      body.push(local.data, name, bytes);
      const central = header(46);
      central.long(0, 0x02014b50); central.short(4, 20); central.short(6, 20); central.short(14, 33);
      central.long(16, crc); central.long(20, bytes.length); central.long(24, bytes.length);
      central.short(28, name.length); central.long(42, offset);
      directory.push(central.data, name);
      offset += 30 + name.length + bytes.length;
      directoryLength += 46 + name.length;
    }
    const end = header(22), count = Object.keys(files).length;
    end.long(0, 0x06054b50); end.short(8, count); end.short(10, count);
    end.long(12, directoryLength); end.long(16, offset);
    return new Blob([...body, ...directory, end.data], {type:xlsxMime});
  }
  function materialWorkbook(title, summary, rows, notes) {
    const sheetRows = [];
    const merges = [];
    function row(values, style = 0, height = 26, merged = false) {
      const index = sheetRows.length + 1;
      const cells = values.map((v, i) => {
        const address = 'ABCDEFGH'[i] + index;
        if (typeof v === 'number') return '<c r="' + address + '" s="' + style + '"><v>' + v + '</v></c>';
        return '<c r="' + address + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
      }).join('');
      sheetRows.push('<row r="' + index + '" ht="' + height + '" customHeight="1">' + cells + '</row>');
      if (merged) merges.push('A' + index + ':F' + index);
    }
    row([title],1,34,true);
    row([summary],3,28,true);
    row(['料号','物料名称','尺寸与安装说明','数量','单位','分类'],2);
    for (const item of rows) row([item.code??item.sku,item.name,item.spec,item.qty,item.unit,item.group],0,32);
    for (const note of notes) row([note],3,28,true);
    const sheet = '<worksheet xmlns="' + ns + '"><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
      [22,42,60,10,10,18].map((w,i) => '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + sheetRows.join('') + '</sheetData><mergeCells count="' + merges.length + '">' + merges.map(ref => '<mergeCell ref="' + ref + '"/>').join('') + '</mergeCells></worksheet>';
    const styles = '<styleSheet xmlns="' + ns + '"><fonts count="3"><font><sz val="11"/><color rgb="FF232B22"/><name val="Microsoft YaHei"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FF18231B"/><name val="Microsoft YaHei"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      ['FF23342F','FFE5EDBD','FFF0F3EC'].map(color => '<fill><patternFill patternType="solid"><fgColor rgb="' + color + '"/><bgColor indexed="64"/></patternFill></fill>').join('') +
      '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4">' +
      [[0,0],[1,2],[2,3],[0,4]].map(([f,b])=>'<xf numFmtId="0" fontId="' + f + '" fillId="' + b + '" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>').join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    const relationship = (id,type,target) => '<Relationship Id="rId' + id + '" Type="' + officeRels + '/' + type + '" Target="' + target + '"/>';
    const rels = (...entries) => '<Relationships xmlns="' + packageRels + '">' + entries.join('') + '</Relationships>';
    return zip({
      '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="' + xlsxMime + '.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
      '_rels/.rels':rels(relationship(1,'officeDocument','xl/workbook.xml')),
      'xl/workbook.xml':'<workbook xmlns="' + ns + '" xmlns:r="' + officeRels + '"><sheets><sheet name="物料清单" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':rels(relationship(1,'worksheet','worksheets/sheet1.xml'),relationship(2,'styles','styles.xml')),
      'xl/styles.xml':styles, 'xl/worksheets/sheet1.xml':sheet
    });
  }
  function workbookBlob(config, result, name) {
    if (result.errors.length) throw new Error(result.errors[0]);
    const title=String(name||config.brand||'FS62 展台').replace(/\.xlsx$/i,'')+'  ·  物料清单';
    const summary=widthText(config.width??6)+' × '+widthText(config.depth??3)+' m 展位　｜　含地总高 '+result.heightMm+' mm　｜　面积 '+result.area+' m²';
    const notes=[
      '画面 '+result.prints+' 张，成品净面积 '+result.printArea.toFixed(2)+' m²　｜　地毯净面积 '+result.carpet+' m²',
      '本清单用于方案沟通。布面与地毯的裁切损耗、现场固定、供电及布线另计。'
    ];
    return materialWorkbook(title,summary,result.rows,notes);
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    const filename = String(name || 'FS62_展台物料清单').replace(/\.xlsx$/i, '').replace(/[<>:"/\\|?*]/g, '_').trim();
    anchor.download = (filename || 'FS62_展台物料清单') + '.xlsx';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
    return blob;
  }
  function exportXlsx(config, result = calc(config), name) {
    return download(workbookBlob(config,result,name),name);
  }
  function exportLayoutXlsx(layout,bom,notes) {
    const project=layout.brief?.theme||'FS62 展台';
    const size=layout.width+' × '+layout.depth+' mm';
    const summary=size+'  ·  限高 '+layout.height+' mm  ·  地毯净面积 '+bom.area+' m²';
    const blob=materialWorkbook(project+' · 方案清单',summary,bom.rows,notes);
    return download(blob,project+'_'+layout.width+'x'+layout.depth+'_方案清单');
  }
  window.FSRules = Object.freeze({calc, exportXlsx, exportLayoutXlsx, workbookBlob});
})();
