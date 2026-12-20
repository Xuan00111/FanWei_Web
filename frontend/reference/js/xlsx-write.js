/* ============================================================
   轻量 XLSX 生成器（零依赖）
   ------------------------------------------------------------
   · 用途：生成「题本导入模板」「能力模型导入模板」等可供下载的 .xlsx
   · 打包方式：zip「存储（不压缩）」，浏览器端不需要任何压缩库
   · 文本一律使用 inlineStr，样式表固定若干种（表头 / 指引 / 示例 / 标题 / 正文 …）
   · 生成的文件可被本原型的 ImportView.parseXlsxFull 正常读回（见 verify-r45）
   ============================================================ */
(function (global) {
  'use strict';

  var TE = global.TextEncoder ? new global.TextEncoder() : null;
  function utf8(s) {
    if (TE) return TE.encode(s);
    var bin = unescape(encodeURIComponent(s)), u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  /* ---------------- CRC32 ---------------- */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256), c, n, k;
    for (n = 0; n < 256; n++) {
      c = n;
      for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------------- zip（stored） ---------------- */
  var DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 16;   /* 2026-12-16 */
  function zipStore(files) {
    var parts = [], central = [], offset = 0, i;
    for (i = 0; i < files.length; i++) {
      var name = utf8(files[i].name), data = files[i].data, crc = crc32(data);
      var lh = new Uint8Array(30 + name.length), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);          /* version needed */
      dv.setUint16(6, 0x0800, true);      /* 文件名 UTF-8 */
      dv.setUint16(8, 0, true);           /* method = stored */
      dv.setUint16(10, 0, true);          /* time */
      dv.setUint16(12, DOS_DATE, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);
      parts.push(lh, data);

      var ch = new Uint8Array(46 + name.length), cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);          /* version made by */
      cv.setUint16(6, 20, true);          /* version needed */
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, DOS_DATE, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true);          /* extra */
      cv.setUint16(32, 0, true);          /* comment */
      cv.setUint16(34, 0, true);          /* disk */
      cv.setUint16(36, 0, true);          /* internal attr */
      cv.setUint32(38, 0, true);          /* external attr */
      cv.setUint32(42, offset, true);     /* local header offset */
      ch.set(name, 46);
      central.push(ch);
      offset += lh.length + data.length;
    }
    var cdSize = 0;
    for (i = 0; i < central.length; i++) cdSize += central[i].length;
    var eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var total = offset + cdSize + 22, out = new Uint8Array(total), pos = 0;
    parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    central.forEach(function (p) { out.set(p, pos); pos += p.length; });
    out.set(eocd, pos);
    return out;
  }

  /* ---------------- XML 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function colName(i) {
    var s = '', n = i + 1;
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function safeSheetName(n, idx) {
    var s = String(n || ('工作表' + (idx + 1))).replace(/[:\\\/\?\*\[\]]/g, ' ').slice(0, 31);
    return s || ('工作表' + (idx + 1));
  }

  /* 样式编号（与 STYLES_XML 中 cellXfs 的顺序一一对应） */
  var S = { DEF: 0, HEAD: 1, GUIDE: 2, DEMO: 3, TITLE: 4, DATA: 5, LABEL: 6, CENTER: 7, NOTE: 8 };

  var STYLES_XML =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="6">' +
    '<font><sz val="11"/><color rgb="FF1F2933"/><name val="微软雅黑"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F2933"/><name val="微软雅黑"/><family val="2"/></font>' +
    '<font><i/><sz val="10"/><color rgb="FF8A6D3B"/><name val="微软雅黑"/><family val="2"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/><family val="2"/></font>' +
    '<font><b/><sz val="14"/><color rgb="FF1F4E79"/><name val="微软雅黑"/><family val="2"/></font>' +
    '<font><sz val="10"/><color rgb="FF7B8794"/><name val="微软雅黑"/><family val="2"/></font>' +
    '</fonts>' +
    '<fills count="5">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF7E6"/><bgColor indexed="64"/></patternFill></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F5F8"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left style="thin"><color rgb="FFCFD8E3"/></left><right style="thin"><color rgb="FFCFD8E3"/></right>' +
    '<top style="thin"><color rgb="FFCFD8E3"/></top><bottom style="thin"><color rgb="FFCFD8E3"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="9">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  function rowCells(r) { return (r && r.c) ? r.c : (Array.isArray(r) ? r : []); }
  function rowStyle(r) { return (r && r.s != null) ? r.s : 0; }
  function rowHeight(r) { return (r && r.h) ? r.h : 0; }

  function sheetXml(sh) {
    var rows = sh.rows || [], maxCol = 0, i;
    for (i = 0; i < rows.length; i++) maxCol = Math.max(maxCol, rowCells(rows[i]).length);
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    if (maxCol && rows.length) xml += '<dimension ref="A1:' + colName(maxCol - 1) + rows.length + '"/>';
    xml += '<sheetViews><sheetView workbookViewId="0">';
    if (sh.freeze) {
      var top = 'A' + (sh.freeze + 1);
      xml += '<pane ySplit="' + sh.freeze + '" topLeftCell="' + top + '" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="' + top + '" sqref="' + top + '"/>';
    }
    xml += '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/>';
    if (sh.widths && sh.widths.length) {
      xml += '<cols>' + sh.widths.map(function (w, ci) {
        return '<col min="' + (ci + 1) + '" max="' + (ci + 1) + '" width="' + w + '" customWidth="1"/>';
      }).join('') + '</cols>';
    }
    xml += '<sheetData>';
    for (i = 0; i < rows.length; i++) {
      var r = rows[i], cs = rowCells(r), st = rowStyle(r), h = rowHeight(r), rn = i + 1;
      xml += '<row r="' + rn + '"' + (h ? ' ht="' + h + '" customHeight="1"' : '') + '>';
      for (var ci = 0; ci < cs.length; ci++) {
        var cell = cs[ci], v = cell, s = st;
        if (cell && typeof cell === 'object' && !Array.isArray(cell)) { v = cell.v; if (cell.s != null) s = cell.s; }
        var ref = colName(ci) + rn;
        if (v === '' || v == null) { xml += '<c r="' + ref + '" s="' + s + '"/>'; continue; }
        if (typeof v === 'number' && isFinite(v)) xml += '<c r="' + ref + '" s="' + s + '"><v>' + v + '</v></c>';
        else xml += '<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
      }
      xml += '</row>';
    }
    xml += '</sheetData></worksheet>';
    return xml;
  }

  var ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  function workbookXml(sheets) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + sheets.map(function (sh, i) {
        return '<sheet name="' + esc(safeSheetName(sh.name, i)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      }).join('') + '</sheets></workbook>';
  }
  function workbookRels(sheets) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (sh, i) {
        return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';
  }
  function contentTypes(sheets) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map(function (sh, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';
  }

  /* sheets: [{ name, widths:[..], freeze:n, rows:[ [..] | {c:[..], s:样式, h:行高} ] }] → Uint8Array */
  function build(sheets) {
    var files = [
      { name: '[Content_Types].xml', data: utf8(contentTypes(sheets)) },
      { name: '_rels/.rels', data: utf8(ROOT_RELS) },
      { name: 'xl/workbook.xml', data: utf8(workbookXml(sheets)) },
      { name: 'xl/_rels/workbook.xml.rels', data: utf8(workbookRels(sheets)) },
      { name: 'xl/styles.xml', data: utf8(STYLES_XML) }
    ];
    sheets.forEach(function (sh, i) {
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: utf8(sheetXml(sh)) });
    });
    return zipStore(files);
  }

  function download(filename, sheets) {
    var u8 = build(sheets);
    var blob = new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    return u8;
  }

  global.XlsxWriter = { build: build, download: download, S: S, colName: colName };
})(window);
