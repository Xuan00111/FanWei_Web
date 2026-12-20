/* ============================================================
   数据导入（测评管理员 · 数据与配置）
   ------------------------------------------------------------
   · 导入其他测评的报告（PDF / Word）：真实选择文件 → 格式校验 → 关联人员与外部项目 → 归档
   · 导入数据结果（Excel / CSV）：真实解析工作表 → 字段映射 → 人员匹配与数值校验 → 写入人才数据源
     写入的数据源可直接作为「九宫格配置」的维度使用
   ============================================================ */
(function (global) {
  'use strict';
  var A = global.App, DB = global.DB, S = A.S;
  var esc = A.esc, btn = A.btn, tag = A.tag, table = A.table;

  /* ---------------- 状态 ---------------- */
  function imp() {
    if (!S.imp) {
      S.imp = {
        kind: 'data',            // 'data' 数据结果（Excel/CSV） | 'report' 测评报告（PDF/Word）
        file: null,              // { name, size, type, ext }
        raw: null,               // DataURL（报告文件保留，用于查看 / 下载）
        preview: null,           // docx 正文文本行（可在线预览）
        head: null,              // 文件头十六进制预览
        sheets: null,            // [{ name, rows: [[...]] }]
        sheetIdx: 0,
        map: { no: '', name: '', fields: [] },   // 列映射（列下标字符串）
        target: 'perfCur',       // 写入的数据源 key；'__new__' 表示新建
        newKey: '', newName: '', newUnit: '分', newMax: 100,
        project: '',             // 外部测评项目名称
        subject: '',             // 报告关联人员
        reportName: '',
        step: 1, err: ''
      };
      /* 默认写入「当年度综合绩效」；若该数据源不存在则回落到第一个数据源 */
      var T0 = talent();
      if (T0.sources.length && !T0.sources.some(function (s) { return s.key === S.imp.target; })) {
        S.imp.target = T0.sources[0].key;
      }
    }
    return S.imp;
  }
  function impLogs() {
    if (!S.importLogs) S.importLogs = DB.IMPORT_LOGS.slice();
    return S.importLogs;
  }
  function talent() {
    if (!S.talent) S.talent = { sources: DB.TALENT.sources.slice(), values: JSON.parse(JSON.stringify(DB.TALENT.values)) };
    return S.talent;
  }
  function nineboxList() {
    if (!S.ninebox) S.ninebox = JSON.parse(JSON.stringify(DB.NINEBOX));
    return S.ninebox;
  }
  /* 供 views-ninebox.js 复用 */
  global.TalentStore = { talent: talent, nineboxList: nineboxList, impLogs: impLogs };

  /* ---------------- 文件格式识别 ---------------- */
  var EXT_OK = {
    data: ['xlsx', 'xls', 'csv'],
    report: ['pdf', 'doc', 'docx']
  };
  var EXT_TXT = { data: '.xlsx / .xls / .csv', report: '.pdf / .doc / .docx' };
  var SNIFF_TXT = { pdf: 'PDF 文档', zip: 'ZIP 压缩包（xlsx / docx）', ole: 'OLE 复合文档（xls / doc）',
    html: 'HTML 表格', xml: 'XML 电子表格', text: '纯文本', unknown: '未知格式' };
  function extOf(name) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }
  function fmtSize(n) {
    if (n == null) return '-';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }
  /* 文件头十六进制（判断真实格式：%PDF / PK(zip) / D0CF11(旧版 xls / doc)） */
  function headHex(buf, n) {
    var u = new Uint8Array(buf, 0, Math.min(n || 8, buf.byteLength)), s = '';
    for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16).toUpperCase() + ' ';
    return s.trim();
  }
  function sniff(buf) {
    var u = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
    if (u.length >= 4 && u[0] === 0x25 && u[1] === 0x50 && u[2] === 0x44 && u[3] === 0x46) return 'pdf';
    if (u.length >= 2 && u[0] === 0x50 && u[1] === 0x4B) return 'zip';
    if (u.length >= 4 && u[0] === 0xD0 && u[1] === 0xCF && u[2] === 0x11 && u[3] === 0xE0) return 'ole';
    var head = '';
    for (var i = 0; i < Math.min(64, u.length); i++) head += String.fromCharCode(u[i]);
    var t = head.replace(/^\uFEFF/, '').replace(/^\s+/, '');
    if (/^<(!doctype html|html|table)/i.test(t)) return 'html';
    if (/^<\?xml/i.test(t)) return 'xml';
    return 'text';
  }

  /* ---------------- CSV 解析 ---------------- */
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var rows = [], row = [], cur = '', q = false, i = 0;
    while (i < text.length) {
      var c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { cur += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        cur += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === ',') { row.push(cur); cur = ''; i++; continue; }
      if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; i++; continue; }
      if (c === '\r') { i++; continue; }
      cur += c; i++;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
  }

  /* ---------------- ZIP / XLSX 解析（zip + DecompressionStream） ---------------- */
  function inflateRaw(u8) {
    var DS = global.DecompressionStream || (typeof DecompressionStream !== 'undefined' ? DecompressionStream : null);
    if (!DS) return Promise.reject(new Error('当前浏览器不支持 DecompressionStream，无法在线解析 .xlsx；请把文件另存为 .csv 后再导入'));
    var ds = new DS('deflate-raw');
    var stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  /* 读取 zip 的中央目录，返回 { name: {method, csize, usize, off} } */
  function zipEntries(buf) {
    var dv = new DataView(buf), out = {}, i, eocd = -1;
    for (i = dv.byteLength - 22; i >= Math.max(0, dv.byteLength - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是合法的 zip / xlsx 文件');
    var n = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
    for (i = 0; i < n; i++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var method = dv.getUint16(off + 10, true);
      var csize = dv.getUint32(off + 20, true);
      var usize = dv.getUint32(off + 24, true);
      var nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true);
      var lho = dv.getUint32(off + 42, true);
      var name = new TextDecoder('utf-8').decode(new Uint8Array(buf, off + 46, nl));
      out[name] = { method: method, csize: csize, usize: usize, off: lho };
      off += 46 + nl + el + cl;
    }
    return out;
  }
  function zipRead(buf, ent) {
    var dv = new DataView(buf);
    if (dv.getUint32(ent.off, true) !== 0x04034b50) throw new Error('zip 条目损坏');
    var nl = dv.getUint16(ent.off + 26, true), el = dv.getUint16(ent.off + 28, true);
    var start = ent.off + 30 + nl + el;
    var u8 = new Uint8Array(buf, start, ent.csize);
    if (ent.method === 0) return Promise.resolve(u8);
    if (ent.method === 8) return inflateRaw(u8);
    return Promise.reject(new Error('不支持的压缩方式：' + ent.method));
  }
  function xmlOf(u8) {
    var txt = new TextDecoder('utf-8').decode(u8);
    return new DOMParser().parseFromString(txt, 'application/xml');
  }
  /* 按 localName 取元素（兼容带命名空间前缀的 XML） */
  function elsByLocal(root, name) {
    var all = root.getElementsByTagName('*'), out = [];
    for (var i = 0; i < all.length; i++) if (all[i].localName === name) out.push(all[i]);
    return out;
  }
  /* 列字母 → 下标（A=0, AA=26） */
  function colIdx(ref) {
    var m = String(ref || '').match(/^([A-Z]+)/);
    if (!m) return 0;
    var s = m[1], n = 0;
    for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n - 1;
  }
  /* 增强版：一次性解析，共享字符串在单元格层面还原 */
  function parseXlsxFull(buf) {
    var ents = zipEntries(buf);
    var sheetKeys = Object.keys(ents).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); })
      .sort(function (a, b) { return (+a.match(/sheet(\d+)/)[1]) - (+b.match(/sheet(\d+)/)[1]); });
    if (!sheetKeys.length) throw new Error('xlsx 中未找到工作表');

    var pShared = ents['xl/sharedStrings.xml'] ? zipRead(buf, ents['xl/sharedStrings.xml']).then(function (u8) {
      var doc = xmlOf(u8), arr = [];
      var sis = doc.getElementsByTagName('si');
      for (var i = 0; i < sis.length; i++) {
        var ts = sis[i].getElementsByTagName('t'), s = '';
        for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
        arr.push(s);
      }
      return arr;
    }) : Promise.resolve([]);

    var pWb = ents['xl/workbook.xml'] ? zipRead(buf, ents['xl/workbook.xml']).then(function (u8) {
      var doc = xmlOf(u8), names = [];
      var ss = doc.getElementsByTagName('sheet');
      for (var i = 0; i < ss.length; i++) names.push(ss[i].getAttribute('name') || ('工作表' + (i + 1)));
      return names;
    }) : Promise.resolve([]);

    var pSheets = Promise.all(sheetKeys.map(function (key) {
      return zipRead(buf, ents[key]);
    }));

    return Promise.all([pShared, pWb, pSheets]).then(function (r) {
      var shared = r[0], wbNames = r[1], raws = r[2];
      var sheets = raws.map(function (u8, si) {
        var doc = xmlOf(u8), rows = [];
        var rs = doc.getElementsByTagName('row');
        for (var i = 0; i < rs.length; i++) {
          var cs = rs[i].getElementsByTagName('c'), row = [];
          for (var j = 0; j < cs.length; j++) {
            var c = cs[j], ci = colIdx(c.getAttribute('r')), t = c.getAttribute('t');
            var vEl = c.getElementsByTagName('v')[0];
            var isEl = c.getElementsByTagName('is')[0];
            var val = '';
            if (t === 'inlineStr' && isEl) {
              var ts = isEl.getElementsByTagName('t');
              for (var k = 0; k < ts.length; k++) val += ts[k].textContent;
            } else if (vEl) {
              val = vEl.textContent;
              if (t === 's') val = shared[+val] != null ? shared[+val] : val;
              /* 数值型单元格（无 t 或 t="n"）还原为数字，与 xls 解析结果保持一致 */
              else if ((!t || t === 'n') && val !== '' && isFinite(+val)) val = +val;
            }
            row[ci] = val;
          }
          for (var q = 0; q < row.length; q++) if (row[q] == null) row[q] = '';
          rows.push(row);
        }
        return { name: wbNames[si] || ('工作表' + (si + 1)), rows: rows };
      });
      return sheets;
    });
  }

  /* ---------------- XLS 解析（OLE2 复合文档 + BIFF 记录） ---------------- */
  function oleWorkbookStream(buf) {
    var dv = new DataView(buf);
    if (dv.byteLength < 512) throw new Error('文件过短，不是合法的 .xls');
    if (dv.getUint32(0, true) !== 0xE011CFD0) throw new Error('不是 OLE 复合文档（.xls）');
    var secSize = 1 << dv.getUint16(30, true), miniSize = 1 << dv.getUint16(32, true);
    var nFat = dv.getUint32(44, true), dirStart = dv.getUint32(48, true);
    var miniCut = dv.getUint32(56, true), miniFatStart = dv.getUint32(60, true);
    var difatStart = dv.getUint32(68, true);
    function sector(s) {
      var o = (s + 1) * secSize;
      if (o < 0 || o + secSize > dv.byteLength) throw new Error('OLE 扇区越界');
      return new Uint8Array(buf, o, secSize);
    }
    var fatSectors = [], i;
    for (i = 0; i < 109 && fatSectors.length < nFat; i++) {
      var v0 = dv.getUint32(76 + i * 4, true);
      if (v0 === 0xFFFFFFFF || v0 === 0xFFFFFFFE) break;
      fatSectors.push(v0);
    }
    var d = difatStart, guard = 0;
    while (d !== 0xFFFFFFFF && d !== 0xFFFFFFFE && guard++ < 4096 && fatSectors.length < nFat) {
      var dsec = sector(d), per = secSize / 4 - 1;
      var ddv = new DataView(dsec.buffer, dsec.byteOffset, dsec.byteLength);
      for (i = 0; i < per && fatSectors.length < nFat; i++) {
        var v1 = ddv.getUint32(i * 4, true);
        if (v1 !== 0xFFFFFFFF && v1 !== 0xFFFFFFFE) fatSectors.push(v1);
      }
      d = ddv.getUint32(per * 4, true);
    }
    var FAT = [];
    fatSectors.forEach(function (fs) {
      var sec = sector(fs), sdv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
      for (var k = 0; k < secSize / 4; k++) FAT.push(sdv.getUint32(k * 4, true));
    });
    function chain(start) {
      var out = [], s = start, g = 0;
      while (s !== 0xFFFFFFFF && s !== 0xFFFFFFFE && g++ < 200000) {
        if (s >= FAT.length) break;
        out.push(s);
        s = FAT[s];
      }
      return out;
    }
    function readChain(start, size) {
      var secs = chain(start), out = new Uint8Array(size), pos = 0;
      for (var k = 0; k < secs.length && pos < size; k++) {
        var sec = sector(secs[k]), n = Math.min(secSize, size - pos);
        out.set(sec.subarray(0, n), pos); pos += n;
      }
      return out;
    }
    function readChainAll(start) {
      var secs = chain(start), out = new Uint8Array(secs.length * secSize), pos = 0;
      secs.forEach(function (s) { out.set(sector(s), pos); pos += secSize; });
      return out;
    }
    /* 目录项 */
    var dirBytes = readChainAll(dirStart), entries = [], root = null;
    for (var p = 0; p + 128 <= dirBytes.length; p += 128) {
      var edv = new DataView(dirBytes.buffer, dirBytes.byteOffset + p, 128);
      var nameLen = edv.getUint16(64, true);
      if (!nameLen) continue;
      var nm = '';
      for (var q = 0; q + 1 < nameLen - 2; q += 2) nm += String.fromCharCode(edv.getUint16(q, true));
      var ent = { name: nm, type: edv.getUint8(66), start: edv.getUint32(116, true), size: edv.getUint32(120, true) };
      entries.push(ent);
      if (ent.type === 5) root = ent;
    }
    var wb = entries.filter(function (e) {
      return e.type === 2 && /^(workbook|book)$/i.test(e.name);
    })[0];
    if (!wb) throw new Error('OLE 文档中未找到 Workbook 数据流');
    if (wb.size >= miniCut || !root) return readChain(wb.start, wb.size);
    /* 小数据流走 mini FAT */
    var miniFatBytes = readChainAll(miniFatStart), MINI = [];
    var mfdv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    for (var m = 0; m + 4 <= miniFatBytes.length; m += 4) MINI.push(mfdv.getUint32(m, true));
    var miniStream = readChain(root.start, root.size);
    var out2 = new Uint8Array(wb.size), pos2 = 0, s2 = wb.start, g2 = 0;
    while (s2 !== 0xFFFFFFFF && s2 !== 0xFFFFFFFE && g2++ < 200000 && pos2 < wb.size) {
      if (s2 >= MINI.length) break;
      var o2 = s2 * miniSize, n2 = Math.min(miniSize, wb.size - pos2);
      if (o2 + n2 > miniStream.length) break;
      out2.set(miniStream.subarray(o2, o2 + n2), pos2); pos2 += n2;
      s2 = MINI[s2];
    }
    return out2;
  }
  /* BIFF 短字符串（uint8 长度 + 标志位） */
  function biffStr(dv, off) {
    var cch = dv.getUint8(off), flags = dv.getUint8(off + 1), p = off + 2;
    var hi = flags & 0x01, rich = flags & 0x08, ext = flags & 0x04;
    if (rich) p += 2;
    if (ext) p += 4;
    var s = '';
    for (var i = 0; i < cch; i++) {
      s += String.fromCharCode(hi ? dv.getUint16(p, true) : dv.getUint8(p));
      p += hi ? 2 : 1;
    }
    return s;
  }
  /* RK 编码 → 数值 */
  function rkNum(rk) {
    var v;
    if (rk & 0x02) {
      v = (rk | 0) >> 2;
    } else {
      var b = new ArrayBuffer(8), bv = new DataView(b);
      bv.setUint32(0, 0, true);
      bv.setUint32(4, (rk & 0xFFFFFFFC) >>> 0, true);
      v = bv.getFloat64(0, true);
    }
    if (rk & 0x01) v = v / 100;
    return v;
  }
  function parseSst(recs) {
    var ri = 0, p = 8, out = [];
    function dvOf() { var r = recs[ri]; return new DataView(r.buffer, r.byteOffset, r.byteLength); }
    var dv0 = dvOf();
    var uniq = dv0.getUint32(4, true);
    for (var i = 0; i < uniq && ri < recs.length; i++) {
      if (p + 3 > recs[ri].length) { ri++; p = 0; if (ri >= recs.length) break; }
      var d = dvOf();
      var cch = d.getUint16(p, true), flags = d.getUint8(p + 2); p += 3;
      var hi = flags & 0x01, rich = flags & 0x08, ext = flags & 0x04;
      var runs = 0, extLen = 0;
      if (rich) {
        if (p + 2 > recs[ri].length) { ri++; p = 0; d = dvOf(); }
        runs = d.getUint16(p, true); p += 2;
      }
      if (ext) {
        if (p + 4 > recs[ri].length) { ri++; p = 0; d = dvOf(); }
        extLen = d.getUint32(p, true); p += 4;
      }
      var s = '', left = cch;
      while (left > 0 && ri < recs.length) {
        if (p >= recs[ri].length) {
          ri++; p = 0;
          if (ri >= recs.length) break;
          d = dvOf();
          hi = d.getUint8(0) & 0x01; p = 1;   /* 续记录首字节为字符宽度标志 */
        }
        var avail = Math.floor((recs[ri].length - p) / (hi ? 2 : 1));
        var take = Math.min(left, avail);
        for (var k = 0; k < take; k++) {
          s += String.fromCharCode(hi ? d.getUint16(p, true) : d.getUint8(p));
          p += hi ? 2 : 1;
        }
        left -= take;
      }
      var skip = runs * 4 + extLen;
      while (skip > 0 && ri < recs.length) {
        var av = recs[ri].length - p;
        if (av <= 0) { ri++; p = 0; continue; }
        var t = Math.min(skip, av); p += t; skip -= t;
      }
      out.push(s);
    }
    return out;
  }
  function parseXls(buf) {
    var u8 = oleWorkbookStream(buf);
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var pos = 0, sheets = [], cur = null, names = [], sst = [], sstRecs = null, lastId = 0, pendingStr = null;
    function put(row, col, val) {
      if (!cur) return;
      while (cur.rows.length <= row) cur.rows.push([]);
      var r = cur.rows[row];
      while (r.length <= col) r.push('');
      r[col] = val;
    }
    while (pos + 4 <= dv.byteLength) {
      var id = dv.getUint16(pos, true), len = dv.getUint16(pos + 2, true), ds = pos + 4;
      if (ds + len > dv.byteLength) break;
      var d = new Uint8Array(u8.buffer, u8.byteOffset + ds, len);
      var ddv = new DataView(u8.buffer, u8.byteOffset + ds, len);
      pos = ds + len;
      if (id === 0x003C) {            /* CONTINUE：接续上一条记录 */
        if (sstRecs && lastId === 0x00FC) sstRecs.push(d);
        continue;
      }
      lastId = id;
      switch (id) {
        case 0x0809:                  /* BOF */
          var dt = len >= 4 ? ddv.getUint16(2, true) : 0;
          cur = (dt === 0x0010) ? { name: '', rows: [] } : null;
          if (cur) sheets.push(cur);
          break;
        case 0x000A: cur = null; break;      /* EOF */
        case 0x0085: names.push(len > 6 ? biffStr(ddv, 6) : ''); break;   /* BOUNDSHEET */
        case 0x00FC: sstRecs = [d]; break;   /* SST */
        case 0x00FD:                  /* LABELSST */
          if (len >= 10) put(ddv.getUint16(0, true), ddv.getUint16(2, true), sst[ddv.getUint32(6, true)] != null ? sst[ddv.getUint32(6, true)] : '');
          break;
        case 0x0204:                  /* LABEL */
          if (len >= 8) put(ddv.getUint16(0, true), ddv.getUint16(2, true), biffStr(ddv, 6));
          break;
        case 0x0203:                  /* NUMBER */
          if (len >= 14) put(ddv.getUint16(0, true), ddv.getUint16(2, true), ddv.getFloat64(6, true));
          break;
        case 0x027E:                  /* RK */
          if (len >= 10) put(ddv.getUint16(0, true), ddv.getUint16(2, true), rkNum(ddv.getUint32(6, true)));
          break;
        case 0x00BD:                  /* MULRK */
          if (len >= 6) {
            var mr = ddv.getUint16(0, true), mc = ddv.getUint16(2, true);
            var cnt = Math.floor((len - 6) / 6);
            for (var mi = 0; mi < cnt; mi++) put(mr, mc + mi, rkNum(ddv.getUint32(6 + mi * 6 + 2, true)));
          }
          break;
        case 0x0006:                  /* FORMULA */
          if (len >= 14) {
            var fr = ddv.getUint16(0, true), fc = ddv.getUint16(2, true);
            if (ddv.getUint16(12, true) === 0xFFFF) {
              var kind = ddv.getUint8(6);
              if (kind === 0) pendingStr = { row: fr, col: fc };
              else if (kind === 1) put(fr, fc, !!ddv.getUint8(8));
              else if (kind === 2) put(fr, fc, '#ERR');
              else put(fr, fc, '');
            } else put(fr, fc, ddv.getFloat64(6, true));
          }
          break;
        case 0x0207:                  /* STRING（公式的字符串结果） */
          if (pendingStr && len >= 3) {
            var sc = ddv.getUint16(0, true), sf = ddv.getUint8(2), sp = 3, shi = sf & 0x01, ss = '';
            for (var si = 0; si < sc; si++) { ss += String.fromCharCode(shi ? ddv.getUint16(sp, true) : ddv.getUint8(sp)); sp += shi ? 2 : 1; }
            put(pendingStr.row, pendingStr.col, ss);
            pendingStr = null;
          }
          break;
        default: break;
      }
    }
    if (sstRecs) { try { sst = parseSst(sstRecs); } catch (e) { sst = []; } }
    sheets.forEach(function (sh, i) { sh.name = names[i] || ('工作表' + (i + 1)); });
    if (!sheets.length) throw new Error('xls 中未找到工作表');
    /* 补齐行内空缺 */
    sheets.forEach(function (sh) {
      sh.rows.forEach(function (r) { for (var q = 0; q < r.length; q++) if (r[q] == null) r[q] = ''; });
      sh.rows = sh.rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
    });
    return sheets;
  }

  /* ---------------- HTML / XML 伪 xls 解析（很多系统导出的 .xls 其实是网页表格） ---------------- */
  function parseHtmlSheets(text) {
    var doc = new DOMParser().parseFromString(text, 'text/html');
    var tbls = doc.getElementsByTagName('table'), out = [];
    for (var i = 0; i < tbls.length; i++) {
      var rows = [], trs = tbls[i].getElementsByTagName('tr');
      for (var r = 0; r < trs.length; r++) {
        var cells = trs[r].getElementsByTagName('td');
        if (!cells.length) cells = trs[r].getElementsByTagName('th');
        var row = [];
        for (var c = 0; c < cells.length; c++) row.push((cells[c].textContent || '').trim());
        if (row.length) rows.push(row);
      }
      if (rows.length) out.push({ name: '工作表' + (out.length + 1), rows: rows });
    }
    return out.length ? out : null;
  }
  function parseXmlSheets(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var wss = elsByLocal(doc, 'Worksheet');
    if (!wss.length) return null;
    var out = [];
    for (var i = 0; i < wss.length; i++) {
      var nm = wss[i].getAttribute('Name') || wss[i].getAttribute('ss:Name') || ('工作表' + (i + 1));
      var rows = [], rs = elsByLocal(wss[i], 'Row');
      for (var r = 0; r < rs.length; r++) {
        var cs = elsByLocal(rs[r], 'Cell'), row = [], ci = 0;
        for (var c = 0; c < cs.length; c++) {
          var idx = cs[c].getAttribute('ss:Index') || cs[c].getAttribute('Index');
          if (idx) { while (ci < (+idx - 1)) { row.push(''); ci++; } }
          var ds = elsByLocal(cs[c], 'Data')[0];
          row.push(ds ? (ds.textContent || '') : ''); ci++;
        }
        rows.push(row);
      }
      out.push({ name: nm, rows: rows });
    }
    return out;
  }

  /* ---------------- docx 正文文本（用于在线预览） ---------------- */
  function docxText(buf) {
    var ents = zipEntries(buf);
    var key = Object.keys(ents).filter(function (k) { return /^word\/document\d*\.xml$/.test(k); })[0];
    if (!key) return Promise.reject(new Error('docx 中未找到正文'));
    return zipRead(buf, ents[key]).then(function (u8) {
      var doc = xmlOf(u8), ps = elsByLocal(doc, 'p'), out = [];
      for (var i = 0; i < ps.length; i++) {
        var ts = elsByLocal(ps[i], 't'), s = '';
        for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
        if (s.trim()) out.push(s.trim());
      }
      return out;
    });
  }

  /* ---------------- 读取文件 ---------------- */
  function readFile(file, kind) {
    var st = imp();
    st.err = '';
    st.sheets = null; st.raw = null; st.head = null; st.preview = null; st.sheetIdx = 0;
    st.map = { no: '', name: '', fields: [] };
    var ext = extOf(file.name);
    st.file = { name: file.name, size: file.size, type: file.type || '', ext: ext };
    if (EXT_OK[kind].indexOf(ext) < 0) {
      st.err = '文件类型不符：当前导入类型只接受 ' + EXT_TXT[kind];
      st.step = 2; A.render(); return;
    }
    if (file.size > 20 * 1024 * 1024) {
      st.err = '文件超过 20MB 上限';
      st.step = 2; A.render(); return;
    }
    if (kind === 'report') { readReport(file, ext); return; }
    var fr = new FileReader();
    fr.onerror = function () { st.err = '文件读取失败'; A.render(); };
    fr.onload = function () {
      var buf = fr.result;
      try {
        st.head = headHex(buf, 8);
        var k = sniff(buf);
        if (k === 'zip') {
          parseXlsxFull(buf).then(function (sheets) { st.sheets = sheets; afterParse(); })
            .catch(function (e) { st.err = 'xlsx 解析失败：' + (e && e.message ? e.message : e); st.step = 2; A.render(); });
          return;
        }
        if (k === 'ole') {
          st.sheets = parseXls(buf);
          afterParse();
          return;
        }
        var txt = new TextDecoder('utf-8').decode(new Uint8Array(buf));
        if (k === 'html') {
          var hs = parseHtmlSheets(txt);
          if (hs) { st.sheets = hs; afterParse(); return; }
        }
        if (k === 'xml') {
          var xs = parseXmlSheets(txt);
          if (xs) { st.sheets = xs; afterParse(); return; }
        }
        st.sheets = [{ name: 'CSV', rows: parseCSV(txt) }];
        afterParse();
      } catch (e2) {
        st.err = '解析失败（' + (SNIFF_TXT[k] || '未知格式') + '）：' + (e2 && e2.message ? e2.message : e2) +
          '。可另存为 .xlsx 或 .csv 后再导入';
        st.step = 2; A.render();
      }
    };
    fr.readAsArrayBuffer(file);
  }
  /* 报告文件：按扩展名 + 文件头双重校验，再读成 DataURL 供查看 / 下载 */
  function readReport(file, ext) {
    var st = imp();
    var want = { pdf: 'pdf', docx: 'zip', doc: 'ole' }[ext];
    var fr = new FileReader();
    fr.onerror = function () { st.err = '文件读取失败'; A.render(); };
    fr.onload = function () {
      var buf = fr.result, k;
      st.head = headHex(buf, 8);
      k = sniff(buf);
      if (k !== want) {
        st.err = '文件内容与扩展名不符：检测到「' + (SNIFF_TXT[k] || '未知格式') + '」，而扩展名为 .' + ext;
        st.step = 2; A.render(); return;
      }
      var fr2 = new FileReader();
      fr2.onerror = function () { st.err = '文件读取失败'; A.render(); };
      fr2.onload = function () {
        st.raw = fr2.result;
        st.step = 3;
        A.render();
        if (ext === 'docx') {
          docxText(buf).then(function (lines) { st.preview = lines; A.render(); })
            .catch(function () { st.preview = null; });
        }
      };
      fr2.readAsDataURL(file);
    };
    fr.readAsArrayBuffer(file);
  }
  /* 解析完成后自动猜测列映射 */
  function afterParse() {
    var st = imp();
    var sh = st.sheets && st.sheets[st.sheetIdx];
    if (!sh || !sh.rows.length) { st.err = '工作表为空'; st.step = 2; A.render(); return; }
    var head = sh.rows[0].map(function (x) { return String(x || '').trim(); });
    st.map.no = ''; st.map.name = ''; st.map.fields = [];
    head.forEach(function (h, i) {
      if (!st.map.no && /工号|员工号|编号|empno|^no$|id/i.test(h)) st.map.no = String(i);
      else if (!st.map.name && /姓名|名字|name/i.test(h)) st.map.name = String(i);
    });
    if (!st.map.no && !st.map.name && head.length) st.map.name = '0';
    /* 指标列默认只勾选「样本值以数字为主」的列，文本列（如部门）不自动勾选 */
    head.forEach(function (h, i) {
      if (String(i) === st.map.no || String(i) === st.map.name) return;
      if (!h) return;
      var sample = sh.rows.slice(1, 12).map(function (r) { return r[i]; })
        .filter(function (x) { return String(x == null ? '' : x).trim() !== ''; });
      if (!sample.length) return;
      var num = sample.filter(function (x) {
        return !isNaN(parseFloat(String(x).replace(/[,，%％\s]/g, '')));
      }).length;
      if (num / sample.length >= 0.6) st.map.fields.push(String(i));
    });
    st.step = 3;
    A.render();
  }

  /* ---------------- 人员匹配与校验 ---------------- */
  function findUserByNo(no) {
    for (var i = 0; i < DB.USERS.length; i++) if (DB.USERS[i].no === String(no).trim()) return DB.USERS[i];
    return null;
  }
  function findUserByName(nm) {
    nm = String(nm || '').trim();
    for (var i = 0; i < DB.USERS.length; i++) if (DB.USERS[i].name === nm) return DB.USERS[i];
    return null;
  }
  function sheetRows() {
    var st = imp();
    var sh = st.sheets && st.sheets[st.sheetIdx];
    return sh ? sh.rows : [];
  }
  /* 预览：[{ rowNo, raw, user, vals: {colIdx: num}, err }] */
  function previewRows() {
    var st = imp(), rows = sheetRows();
    if (!rows.length) return [];
    var out = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      var no = st.map.no !== '' ? r[+st.map.no] : '';
      var nm = st.map.name !== '' ? r[+st.map.name] : '';
      var u = (no && findUserByNo(no)) || (nm && findUserByName(nm)) || null;
      var vals = {}, bad = [];
      st.map.fields.forEach(function (ci) {
        var raw = r[+ci];
        var v = parseFloat(String(raw).replace(/[,，%％\s]/g, ''));
        if (isNaN(v)) { bad.push(ci); vals[ci] = null; } else vals[ci] = v;
      });
      var err = '';
      if (!u) err = '未匹配到人员';
      else if (bad.length) err = '数值无法识别（' + bad.map(function (c) {
        var hd = rows[0][+c]; return hd || ('第' + (+c + 1) + '列');
      }).join('、') + '）';
      out.push({ rowNo: i + 1, no: no, name: nm, user: u, vals: vals, err: err });
    }
    return out;
  }
  function srcOf(key) {
    return talent().sources.filter(function (s) { return s.key === key; })[0] || null;
  }

  /* ---------------- 页面 ---------------- */
  A.route('import', {
    render: function () {
      var st = imp();
      var h = A.pageHead('数据导入', '把其他测评工具产出的报告与数据结果导入本系统；导入的数据源可直接用于「九宫格配置」',
        btn('下载导入模板', 'impTpl') + btn('九宫格配置', 'go', 'ninebox'));

      h += A.alert('info', '<b>两类导入：</b><br>' +
        '· <b>测评报告（.pdf / .doc / .docx）</b>：导入其他测评工具生成的个人报告，关联到人员与外部测评项目后归档，可在下方记录中查看 / 下载。<br>' +
        '· <b>数据结果（.xlsx / .xls / .csv）</b>：导入其他测评的得分结果（如绩效、锐途潜力、锐途管理能力），系统按<b>工号或姓名</b>匹配人员，' +
        '校验通过后写入指定<b>人才数据源</b>；该数据源即可作为九宫格的横轴 / 纵轴维度。<br>' +
        '<b>文件要求：</b>单文件 ≤ 20MB；首行为表头；.docx 可在线预览正文，.doc 仅支持下载查看。');

      /* 一、导入类型 */
      h += '<div class="card"><h3>一、选择导入类型</h3>' +
        '<div class="grid g2">' +
        [['data', '数据结果（.xlsx / .xls / .csv）', '导入其他测评的得分结果，匹配人员后写入人才数据源，供九宫格使用'],
         ['report', '测评报告（.pdf / .doc / .docx）', '导入其他测评工具生成的个人报告，关联人员与外部项目后归档']].map(function (x) {
          var on = st.kind === x[0];
          return '<div class="ex-kind' + (on ? ' on' : '') + '" data-act="impKind" data-arg="' + x[0] + '" style="cursor:pointer">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
            '<input type="radio" name="impkind" ' + (on ? 'checked' : '') + ' style="pointer-events:none">' +
            '<b style="font-size:14px">' + esc(x[1]) + '</b></div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-top:6px">' + esc(x[2]) + '</div></div>';
        }).join('') + '</div></div>';

      /* 二、选择文件 */
      h += '<div class="card"><h3>二、选择文件<span class="more">' +
        (st.kind === 'report' ? '支持 ' + EXT_TXT.report : '支持 ' + EXT_TXT.data) + '</span></h3>' +
        '<div style="border:2px dashed #cfd8e3;border-radius:8px;padding:24px;text-align:center;background:#fafbfc">' +
        (st.file
          ? '<div style="font-size:15px;margin-bottom:6px">📄 ' + esc(st.file.name) + '</div>' +
            '<div style="font-size:12.5px;color:#7b8794;margin-bottom:12px">' + fmtSize(st.file.size) +
            (st.file.type ? ' · ' + esc(st.file.type) : '') + (st.head ? ' · 文件头 ' + esc(st.head) : '') + '</div>'
          : '<div style="font-size:14px;color:#52606d;margin-bottom:10px">点击选择文件，或把文件拖到此处</div>') +
        '<input type="file" id="imp-file" style="display:none" ' +
        (st.kind === 'report' ? 'accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"'
          : 'accept=".xlsx,.xls,.csv"') +
        ' data-change="impFile">' +
        '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">' +
        btn(st.file ? '重新选择文件' : '选择文件', 'impPick') +
        btn('使用示例文件', 'impDemo', null, 'ghost') +
        '</div>' +
        '<div style="font-size:12px;color:#9aa5b1;margin-top:10px">示例文件用于快速体验完整导入流程（无需准备真实文件）</div>' +
        '</div>' +
        (st.err ? A.alert('err', '<b>无法继续：</b>' + esc(st.err)) : '') +
        '</div>';

      /* 三、解析与映射 */
      if (st.step >= 3 && st.file && !st.err) {
        h += st.kind === 'report' ? reportStep(st) : dataStep(st);
      }

      /* 四、导入记录 */
      h += '<div class="card"><h3>导入记录<span class="more">共 ' + impLogs().length + ' 条</span></h3>' +
        table([{ label: '时间' }, { label: '类型' }, { label: '文件' }, { label: '外部测评项目' },
          { label: '导入目标' }, { label: '结果' }, { label: '操作人' }, { label: '操作', act: 1 }],
          impLogs().map(function (r) {
            var op = r.kind === '测评报告'
              ? (r.raw ? btn('查看', 'impView', r.id, 'sm') + ' ' + btn('下载', 'impDl', r.id, 'sm') : '<span style="color:#9aa5b1">示例数据</span>') + ' ' + btn('删除', 'impDel', r.id, 'sm danger')
              : btn('查看明细', 'impDetail', r.id, 'sm') + ' ' + btn('删除', 'impDel', r.id, 'sm danger');
            return [esc(r.t), tag(r.kind, r.kind === '测评报告' ? 'info' : 'ok'),
              esc(r.file) + '<div style="font-size:12px;color:#7b8794">' + fmtSize(r.size) + '</div>',
              esc(r.project || '-'), esc(r.target || '-'),
              '<b>' + r.ok + '</b> / ' + r.rows + ' 条' + (r.fail ? '，失败 <b style="color:#c0392b">' + r.fail + '</b>' : ''),
              esc(r.who), '<div style="display:flex;gap:6px;flex-wrap:wrap">' + op + '</div>'];
          })) + '</div>';

      h += A.alert('warn', '<b>导入说明：</b>导入操作记入审计日志；数据结果写入后，<b>已配置并引用该数据源的九宫格会立即按新数值重新落位</b>。' +
        '报告文件仅作归档与查阅，不参与本系统的计分与报告生成。');
      return h;
    }
  });

  /* ---- 数据结果：字段映射 + 校验预览 ---- */
  function dataStep(st) {
    var rows = sheetRows();
    var head = rows.length ? rows[0].map(function (x) { return String(x || '').trim(); }) : [];
    var pv = previewRows();
    var okRows = pv.filter(function (r) { return !r.err; });
    var badRows = pv.filter(function (r) { return !!r.err; });
    var T = talent();

    var h = '<div class="card"><h3>三、字段映射与数据源<span class="more">已解析 ' + rows.length + ' 行（含表头）</span></h3>';
    if (st.sheets && st.sheets.length > 1) {
      h += '<div class="form-row"><label>工作表</label><div class="ctl"><select data-change="impSheet" style="width:260px">' +
        st.sheets.map(function (s, i) {
          return '<option value="' + i + '"' + (i === st.sheetIdx ? ' selected' : '') + '>' + esc(s.name) + '（' + s.rows.length + ' 行）</option>';
        }).join('') + '</select></div></div>';
    }
    h += '<div class="grid g3" style="margin-bottom:12px">' +
      '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">工号列</div>' +
      '<select data-change="impMapNo" style="width:100%"><option value="">（不指定）</option>' +
      head.map(function (x, i) {
        return '<option value="' + i + '"' + (String(i) === st.map.no ? ' selected' : '') + '>' + esc(x || ('第' + (i + 1) + '列')) + '</option>';
      }).join('') + '</select></div>' +
      '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">姓名列</div>' +
      '<select data-change="impMapName" style="width:100%"><option value="">（不指定）</option>' +
      head.map(function (x, i) {
        return '<option value="' + i + '"' + (String(i) === st.map.name ? ' selected' : '') + '>' + esc(x || ('第' + (i + 1) + '列')) + '</option>';
      }).join('') + '</select></div>' +
      '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">外部测评项目名称</div>' +
      '<input type="text" data-input="impProject" value="' + esc(st.project) + '" placeholder="如：2026年锐途管理能力测评" style="width:100%"></div>' +
      '</div>';

    h += '<div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">指标列（可多选，将写入同一个数据源）</div>' +
      '<div class="pool-box" style="padding:12px;min-height:0;gap:8px">' +
      head.map(function (x, i) {
        if (String(i) === st.map.no || String(i) === st.map.name) return '';
        var on = st.map.fields.indexOf(String(i)) >= 0;
        return '<label class="pool-chip" style="cursor:pointer;padding:5px 12px">' +
          '<input type="checkbox" data-change="impField" data-arg="' + i + '"' + (on ? ' checked' : '') + ' style="margin-right:6px">' +
          esc(x || ('第' + (i + 1) + '列')) + '</label>';
      }).join('') + '</div>';

    h += '<div class="form-row" style="margin-top:14px"><label>写入数据源</label><div class="ctl">' +
      '<select data-change="impTarget" style="width:300px">' +
      T.sources.map(function (s) {
        return '<option value="' + esc(s.key) + '"' + (st.target === s.key ? ' selected' : '') + '>' +
          esc(s.name) + '（' + esc(s.key) + ' · ' + s.min + '~' + s.max + s.unit + '）</option>';
      }).join('') +
      '<option value="__new__"' + (st.target === '__new__' ? ' selected' : '') + '>+ 新建数据源…</option></select>' +
      (st.target !== '__new__' && srcOf(st.target)
        ? '<span style="font-size:12.5px;color:#7b8794;margin-left:10px">来源：' + esc(srcOf(st.target).from) + '</span>' : '') +
      '</div></div>';

    if (st.target === '__new__') {
      h += '<div class="grid g4" style="margin-bottom:12px">' +
        '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px">数据源标识（英文）</div>' +
        '<input type="text" data-input="impNewKey" value="' + esc(st.newKey) + '" placeholder="如 ruitu2" style="width:100%"></div>' +
        '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px">数据源名称</div>' +
        '<input type="text" data-input="impNewName" value="' + esc(st.newName) + '" placeholder="如 锐途 · 专业能力" style="width:100%"></div>' +
        '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px">单位</div>' +
        '<input type="text" data-input="impNewUnit" value="' + esc(st.newUnit) + '" style="width:100%"></div>' +
        '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px">满分</div>' +
        '<input type="number" data-input="impNewMax" value="' + esc(st.newMax) + '" style="width:100%"></div>' +
        '</div>';
    }

    h += A.alert(badRows.length ? 'warn' : 'ok',
      '解析完成：共 <b>' + pv.length + '</b> 行数据，匹配成功 <b>' + okRows.length + '</b> 行' +
      (badRows.length ? '，<b style="color:#c0392b">' + badRows.length + '</b> 行存在问题（不会导入）' : '') + '。');

    h += '<div style="max-height:300px;overflow:auto;margin-bottom:12px">' +
      table([{ label: '行号', num: 1 }, { label: '工号' }, { label: '姓名' }, { label: '匹配人员' }, { label: '部门 / 岗位' }]
        .concat(st.map.fields.map(function (ci) { return { label: head[+ci] || ('第' + (+ci + 1) + '列'), num: 1 }; }))
        .concat([{ label: '校验' }]),
        pv.slice(0, 200).map(function (r) {
          var u = r.user;
          return ['<span class="mono">' + r.rowNo + '</span>', esc(r.no || '-'), esc(r.name || '-'),
            u ? '<b>' + esc(u.name) + '</b>' : '<span style="color:#c0392b">未匹配</span>',
            u ? esc(u.org + ' · ' + u.pos) : '-']
            .concat(st.map.fields.map(function (ci) {
              return r.vals[ci] == null ? '<span style="color:#c0392b">—</span>' : esc(r.vals[ci]);
            }))
            .concat([r.err ? tag(r.err, 'err') : tag('通过', 'ok')]);
        })) + '</div>' +
      (pv.length > 200 ? '<div style="font-size:12.5px;color:#7b8794;margin-bottom:10px">仅预览前 200 行，导入时处理全部 ' + pv.length + ' 行</div>' : '');

    h += '<div style="display:flex;gap:8px;justify-content:flex-end">' +
      btn('清空重选', 'impReset') +
      (badRows.length ? btn('下载问题清单', 'impBad') : '') +
      '<button class="btn primary' + (okRows.length && st.map.fields.length ? '' : ' disabled') + '" data-act="impDoData">导入 ' + okRows.length + ' 条数据</button>' +
      '</div></div>';
    return h;
  }

  /* ---- 测评报告：关联人员与项目 ---- */
  function reportStep(st) {
    var sub = st.subject ? A.user(st.subject) : null;
    var ext = st.file ? st.file.ext : '';
    var h = '<div class="card"><h3>三、关联人员与外部项目</h3>' +
      '<div class="grid g2" style="margin-bottom:12px">' +
      '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">关联人员（按姓名 / 工号检索）</div>' +
      '<input type="text" data-input="impSubKw" value="' + esc(st.subKw || '') + '" placeholder="输入姓名或工号" style="width:100%;margin-bottom:6px">' +
      (st.subKw ? '<div class="msel-list" style="max-height:150px">' +
        DB.USERS.filter(function (u) {
          return (u.name + u.no + u.org).indexOf(st.subKw) >= 0;
        }).slice(0, 20).map(function (u) {
          return '<div class="msel-opt" data-act="impSubPick" data-arg="' + esc(u.id) + '">' +
            '<b>' + esc(u.name) + '</b><span style="color:#7b8794;font-size:12px">　' + esc(u.no + ' · ' + u.org + ' · ' + u.pos) + '</span></div>';
        }).join('') + '</div>' : '') +
      (sub ? '<div style="margin-top:8px;font-size:13px">已选：<b>' + esc(sub.name) + '</b>　<span style="color:#7b8794">' +
        esc(sub.no + ' · ' + sub.org + ' · ' + sub.pos) + '</span></div>' : '') +
      '</div>' +
      '<div><div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">外部测评项目名称</div>' +
      '<input type="text" data-input="impProject" value="' + esc(st.project) + '" placeholder="如：2026年锐途管理能力测评" style="width:100%;margin-bottom:10px">' +
      '<div style="font-size:13px;color:#52606d;margin-bottom:6px;font-weight:600">报告名称（选填）</div>' +
      '<input type="text" data-input="impRepName" value="' + esc(st.reportName) + '" placeholder="默认取文件名" style="width:100%"></div>' +
      '</div>' +
      (ext === 'docx' && st.preview && st.preview.length
        ? '<div style="border:1px solid #e1e7ee;border-radius:6px;padding:10px 12px;max-height:180px;overflow:auto;margin-bottom:10px;background:#fafbfc">' +
          '<div style="font-size:12px;color:#7b8794;margin-bottom:6px">正文预览（.docx）</div>' +
          st.preview.slice(0, 40).map(function (t) { return '<div style="font-size:13px;line-height:1.8">' + esc(t) + '</div>'; }).join('') +
          (st.preview.length > 40 ? '<div style="font-size:12px;color:#9aa5b1">……仅预览前 40 段</div>' : '') + '</div>'
        : '') +
      A.alert('info', '报告文件导入后<b>仅作归档与查阅</b>：不参与本系统的计分、报告生成与授权流程，也不会出现在受测者本人的「我的报告」中。' +
        (ext === 'doc' ? '<br>· <b>.doc</b>（旧版 Word）不支持在线预览，导入后可下载到本地查看。' : '') +
        (ext === 'docx' ? '<br>· <b>.docx</b> 可在线预览正文，导入后也可下载原文件。' : '')) +
      '<div style="display:flex;gap:8px;justify-content:flex-end">' +
      btn('清空重选', 'impReset') +
      '<button class="btn primary' + (st.subject && st.project ? '' : ' disabled') + '" data-act="impDoReport">导入报告</button>' +
      '</div></div>';
    return h;
  }

  /* ---------------- 动作 ---------------- */
  A.on('impKind', function (k) {
    var st = imp();
    if (st.kind === k) return;
    st.kind = k; st.file = null; st.raw = null; st.sheets = null; st.head = null; st.preview = null;
    st.err = ''; st.step = 1; st.map = { no: '', name: '', fields: [] };
    A.render();
  });
  A.on('impPick', function () {
    var el = document.getElementById('imp-file');
    if (el) el.click();
  });
  A.on('impFile', function (v, el) {
    var f = el && el.files && el.files[0];
    if (!f) return;
    readFile(f, imp().kind);
  });
  A.on('impReset', function () {
    var st = imp();
    st.file = null; st.raw = null; st.sheets = null; st.head = null; st.preview = null; st.err = ''; st.step = 1;
    st.map = { no: '', name: '', fields: [] };
    A.render();
  });
  A.on('impSheet', function (v) { imp().sheetIdx = +v || 0; afterParse(); });
  A.on('impMapNo', function (v) { var st = imp(); st.map.no = v; st.map.fields = st.map.fields.filter(function (c) { return c !== v; }); A.render(); });
  A.on('impMapName', function (v) { var st = imp(); st.map.name = v; st.map.fields = st.map.fields.filter(function (c) { return c !== v; }); A.render(); });
  A.on('impField', function (arg, el) {
    var st = imp(), i = st.map.fields.indexOf(String(arg));
    if (el && el.checked) { if (i < 0) st.map.fields.push(String(arg)); }
    else if (i >= 0) st.map.fields.splice(i, 1);
    A.render();
  });
  A.on('impTarget', function (v) { imp().target = v; A.render(); });
  A.on('impProject', function (v) { imp().project = v; });
  A.on('impNewKey', function (v) { imp().newKey = v; });
  A.on('impNewName', function (v) { imp().newName = v; });
  A.on('impNewUnit', function (v) { imp().newUnit = v; });
  A.on('impNewMax', function (v) { imp().newMax = +v || 100; });
  A.on('impSubKw', function (v) { imp().subKw = v; A.render(); });
  A.on('impSubPick', function (uid) {
    var st = imp();
    st.subject = uid; st.subKw = '';
    A.render();
  });
  A.on('impRepName', function (v) { imp().reportName = v; });

  /* 示例文件：一键体验完整流程 */
  A.on('impDemo', function () {
    var st = imp();
    st.err = '';
    if (st.kind === 'report') {
      st.file = { name: '锐途管理能力测评_李敏.pdf', size: 736512, type: 'application/pdf', ext: 'pdf' };
      st.head = '25 50 44 46 2D 31 2E 37';
      st.raw = null;
      st.preview = null;
      st.subject = 'u4';
      st.project = '2026年锐途管理能力测评';
      st.reportName = '李敏 · 锐途管理能力测评报告';
      st.step = 3;
      A.toast('已载入示例报告（演示数据，非真实文件）', 'ok');
      A.render();
      return;
    }
    var rows = [['工号', '姓名', '部门', '锐途管理能力']];
    DB.USERS.filter(function (u) { return u.status === '在职'; }).slice(0, 14).forEach(function (u, i) {
      rows.push([u.no, u.name, u.org, (62 + ((i * 7) % 33) + 0.5).toFixed(1)]);
    });
    rows.push(['99999', '外部人员', '外部单位', '80']);   /* 演示「未匹配到人员」 */
    st.file = { name: '锐途管理能力结果_2026.xlsx', size: 24576, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
    st.head = '50 4B 03 04 14 00 06 00';
    st.sheets = [{ name: '锐途结果', rows: rows }];
    st.sheetIdx = 0;
    st.project = '2026年锐途管理能力测评';
    st.target = 'ruitu';
    afterParse();
    A.toast('已载入示例 Excel（演示数据，非真实文件）', 'ok');
  });

  /* 下载导入模板（真实生成 CSV） */
  A.on('impTpl', function () {
    var st = imp();
    var csv = st.kind === 'report'
      ? '\uFEFF说明,报告文件无需模板，直接选择 .pdf / .doc / .docx 文件即可\r\n'
      : '\uFEFF工号,姓名,部门,指标名称\r\n10045,王建国,一工厂,85.5\r\n10088,李敏,二工厂,78\r\n';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = st.kind === 'report' ? '报告导入说明.csv' : '数据结果导入模板.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    A.toast('已下载导入模板', 'ok');
  });

  /* 下载问题清单 */
  A.on('impBad', function () {
    var bad = previewRows().filter(function (r) { return !!r.err; });
    var csv = '\uFEFF行号,工号,姓名,问题\r\n' + bad.map(function (r) {
      return [r.rowNo, r.no || '', r.name || '', r.err].join(',');
    }).join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '导入问题清单.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    A.toast('已下载问题清单（' + bad.length + ' 行）', 'ok');
  });

  /* 执行数据导入 */
  A.on('impDoData', function () {
    var st = imp(), T = talent();
    var pv = previewRows();
    var okRows = pv.filter(function (r) { return !r.err; });
    if (!okRows.length) { A.toast('没有可导入的数据', 'err'); return; }
    if (!st.map.fields.length) { A.toast('请至少勾选一个指标列', 'err'); return; }
    if (!st.project.trim()) { A.toast('请填写外部测评项目名称', 'err'); return; }

    var key = st.target, srcName = '';
    if (key === '__new__') {
      if (!st.newKey.trim() || !st.newName.trim()) { A.toast('请填写数据源标识与名称', 'err'); return; }
      if (srcOf(st.newKey.trim())) { A.toast('数据源标识已存在', 'err'); return; }
      key = st.newKey.trim();
      srcName = st.newName.trim();
      T.sources.push({ key: key, name: srcName, unit: st.newUnit || '分', min: 0, max: +st.newMax || 100,
        from: st.project.trim(), desc: '由「' + st.file.name + '」导入' });
    } else {
      var s0 = srcOf(key);
      srcName = s0 ? s0.name : key;
    }
    var src = srcOf(key);
    var max = src ? src.max : 100, over = 0;
    okRows.forEach(function (r) {
      if (!T.values[r.user.id]) T.values[r.user.id] = {};
      /* 多指标列时取平均写入同一数据源 */
      var vs = st.map.fields.map(function (ci) { return r.vals[ci]; }).filter(function (x) { return x != null; });
      var v = vs.reduce(function (a, b) { return a + b; }, 0) / vs.length;
      if (v > max) { over++; v = max; }
      T.values[r.user.id][key] = Math.round(v * 10) / 10;
    });
    var rec = {
      id: 'IMP-' + A.nowTime().replace(/[:]/g, '') + '-' + (impLogs().length + 1),
      t: '2026-12-13 ' + A.nowTime().slice(0, 5), who: A.ident().name, kind: '数据结果',
      file: st.file.name, size: st.file.size, rows: pv.length, ok: okRows.length, fail: pv.length - okRows.length,
      project: st.project.trim(), target: srcName + '（' + key + '）',
      note: over ? '有 ' + over + ' 条数值超出满分，已按满分写入' : '全部校验通过'
    };
    impLogs().unshift(rec);
    A.logAudit('导入数据结果', st.file.name + ' → ' + rec.target + ' · 成功 ' + rec.ok + ' 条', true);
    A.toast('已导入 ' + rec.ok + ' 条数据到「' + srcName + '」', 'ok');
    var keepKind = st.kind;
    S.imp = null; imp().kind = keepKind;
    A.render();
  });

  /* 执行报告导入 */
  A.on('impDoReport', function () {
    var st = imp();
    if (!st.subject) { A.toast('请选择关联人员', 'err'); return; }
    if (!st.project.trim()) { A.toast('请填写外部测评项目名称', 'err'); return; }
    var u = A.user(st.subject);
    var rec = {
      id: 'IMP-' + A.nowTime().replace(/[:]/g, '') + '-' + (impLogs().length + 1),
      t: '2026-12-13 ' + A.nowTime().slice(0, 5), who: A.ident().name, kind: '测评报告',
      file: st.file.name, size: st.file.size, rows: 1, ok: 1, fail: 0,
      project: st.project.trim(), target: u.name + '（' + u.no + '）',
      note: st.reportName.trim() || st.file.name, raw: st.raw, preview: st.preview, subject: st.subject
    };
    impLogs().unshift(rec);
    A.logAudit('导入测评报告', st.file.name + ' → ' + rec.target + ' · ' + rec.project, true);
    A.toast('已导入报告：' + rec.target, 'ok');
    var keepKind = st.kind;
    S.imp = null; imp().kind = keepKind;
    A.render();
  });

  A.on('impView', function (id) {
    var r = impLogs().filter(function (x) { return x.id === id; })[0];
    if (!r || !r.raw) { A.toast('该记录为示例数据，无实际文件', 'warn'); return; }
    var ext = extOf(r.file);
    var head = '<div style="font-size:13px;color:#52606d;margin-bottom:10px">' + esc(r.project) + '　｜　' + esc(r.file) + '　｜　' + fmtSize(r.size) + '</div>';
    var body;
    if (ext === 'pdf') {
      body = head + '<iframe src="' + r.raw + '" style="width:100%;height:460px;border:1px solid #e1e7ee;border-radius:6px"></iframe>';
    } else if (r.preview && r.preview.length) {
      body = head + '<div style="max-height:460px;overflow:auto;border:1px solid #e1e7ee;border-radius:6px;padding:12px 14px;background:#fff">' +
        r.preview.map(function (t) { return '<div style="font-size:13.5px;line-height:1.9">' + esc(t) + '</div>'; }).join('') + '</div>';
    } else {
      body = head + A.alert('info', '<b>' + esc('.' + ext) + '</b> 格式不支持在线预览，请下载到本地后用 Word 打开查看。');
    }
    A.modal('查看导入报告 · ' + esc(r.target), body,
      btn('关闭', 'closeModal') + btn('下载', 'impDl', r.id, 'primary'), 'wide');
  });
  A.on('impDl', function (id) {
    var r = impLogs().filter(function (x) { return x.id === id; })[0];
    if (!r || !r.raw) { A.toast('该记录为示例数据，无实际文件', 'warn'); return; }
    var a = document.createElement('a');
    a.href = r.raw; a.download = r.file;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    A.toast('已开始下载：' + r.file, 'ok');
  });
  A.on('impDetail', function (id) {
    var r = impLogs().filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    A.modal('导入明细 · ' + esc(r.file),
      A.kv([['导入时间', esc(r.t)], ['操作人', esc(r.who)], ['外部测评项目', esc(r.project)],
        ['写入目标', esc(r.target)], ['记录数', r.rows + ' 条'], ['成功 / 失败', r.ok + ' / ' + r.fail],
        ['说明', esc(r.note || '-')]]) +
      A.alert('info', '导入的数据已写入人才数据源；如需查看落位效果，可前往「九宫格配置」把该数据源设为横轴或纵轴维度。'),
      btn('关闭', 'closeModal') + btn('前往九宫格配置', 'impGoNb', null, 'primary'));
  });
  A.on('impGoNb', function () { A.closeModal(); A.go('ninebox'); });
  A.on('impDel', function (id) {
    var logs = impLogs();
    var r = logs.filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    A.confirm('删除导入记录', '将删除导入记录「' + esc(r.file) + '」。<br><span style="font-size:13px;color:#7b8794">' +
      (r.kind === '数据结果' ? '已写入人才数据源的数值<b>不会</b>被回滚</span>' : '已归档的报告文件将一并删除。</span>'),
      '确认删除', function () {
        S.importLogs = logs.filter(function (x) { return x.id !== id; });
        A.logAudit('删除导入记录', r.file, true);
        A.toast('已删除导入记录', 'ok');
        A.render();
      });
  });

  /* 供测试与其它模块使用 */
  /* 通用读表：把 .xlsx / .xls / .csv / html / xml 读成 [{ name, rows }]，供「题本导入」等其它模块复用 */
  function readSheets(file) {
    return new Promise(function (resolve, reject) {
      var ext = extOf(file.name);
      if (['xlsx', 'xls', 'csv'].indexOf(ext) < 0) {
        reject(new Error('文件类型不符：题本导入只接受 .xlsx / .xls / .csv')); return;
      }
      if (file.size > 20 * 1024 * 1024) { reject(new Error('文件超过 20MB 上限')); return; }
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.onload = function () {
        var buf = fr.result, k;
        try {
          k = sniff(buf);
          if (k === 'zip') { parseXlsxFull(buf).then(resolve, function (e) { reject(new Error('xlsx 解析失败：' + (e && e.message ? e.message : e))); }); return; }
          if (k === 'ole') { resolve(parseXls(buf)); return; }
          var txt = new TextDecoder('utf-8').decode(new Uint8Array(buf));
          if (k === 'html') { var hs = parseHtmlSheets(txt); if (hs) { resolve(hs); return; } }
          if (k === 'xml') { var xs = parseXmlSheets(txt); if (xs) { resolve(xs); return; } }
          resolve([{ name: 'CSV', rows: parseCSV(txt) }]);
        } catch (e2) {
          reject(new Error('解析失败（' + (SNIFF_TXT[k] || '未知格式') + '）：' + (e2 && e2.message ? e2.message : e2)));
        }
      };
      fr.readAsArrayBuffer(file);
    });
  }

  global.ImportView = {
    parseCSV: parseCSV, parseXlsxFull: parseXlsxFull, parseXls: parseXls,
    parseHtmlSheets: parseHtmlSheets, parseXmlSheets: parseXmlSheets,
    sniff: sniff, previewRows: previewRows, EXT_OK: EXT_OK,
    readSheets: readSheets, extOf: extOf
  };
})(window);
