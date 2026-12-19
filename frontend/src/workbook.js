// Extracted from the supplied demo views-import.js. No mock employees or data.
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
export function parseCSV(text, strict = false) {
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
  if (strict && q) throw new Error('答卷文件不完整，请重新导出')
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(function (r) { return r.some(function (x) { return String(x).trim() !== ''; }); });
}

/* ---------------- ZIP / XLSX 解析（zip + DecompressionStream） ---------------- */
async function inflateRaw(u8, expected) {
  var DS = globalThis.DecompressionStream || (typeof DecompressionStream !== 'undefined' ? DecompressionStream : null);
  if (!DS) return Promise.reject(new Error('当前浏览器不支持 DecompressionStream，无法在线解析 .xlsx；请把文件另存为 .csv 后再导入'));
  var ds = new DS('deflate-raw');
  var stream = new Blob([u8]).stream().pipeThrough(ds);
  const reader = stream.getReader()
  const out = new Uint8Array(expected)
  let offset = 0
  while (true) {
    const {done, value} = await reader.read()
    if (done) break
    if (offset + value.length > expected) {
      await reader.cancel()
      throw new Error('工作簿解压尺寸异常')
    }
    out.set(value, offset)
    offset += value.length
  }
  if (offset !== expected) throw new Error('工作簿内容不完整')
  return out
}
/* 读取 zip 的中央目录，返回 { name: {method, csize, usize, off} } */
function zipEntries(buf) {
  var dv = new DataView(buf), out = Object.create(null), i, eocd = -1;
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
  if (ent.method === 8) return inflateRaw(u8, ent.usize);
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
  if (Object.values(ents).reduce((n,e)=>n+e.usize,0)>32*1024*1024) throw new Error('工作簿展开后超过 32 MB');
  var sheetKeys = Object.keys(ents).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); })
    .sort(function (a, b) { return (+a.match(/sheet(\d+)/)[1]) - (+b.match(/sheet(\d+)/)[1]); });
  if (!sheetKeys.length) throw new Error('xlsx 中未找到工作表');

  var pShared = ents['xl/sharedStrings.xml'] ? zipRead(buf, ents['xl/sharedStrings.xml']).then(function (u8) {
    var doc = xmlOf(u8), arr = [];
    var sis = elsByLocal(doc, 'si');
    for (var i = 0; i < sis.length; i++) {
      var ts = elsByLocal(sis[i], 't'), s = '';
      for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
      arr.push(s);
    }
    return arr;
  }) : Promise.resolve([]);

  var pWb = ents['xl/workbook.xml'] ? zipRead(buf, ents['xl/workbook.xml']).then(function (u8) {
    var doc = xmlOf(u8), names = [];
    var ss = elsByLocal(doc, 'sheet');
    for (var i = 0; i < ss.length; i++) names.push(ss[i].getAttribute('name') || ('工作表' + (i + 1)));
    return names;
  }) : Promise.resolve([]);

  var pSheets = Promise.all(sheetKeys.map(function (key) {
    return zipRead(buf, ents[key]);
  }));

  return Promise.all([pShared, pWb, pSheets]).then(function (r) {
    var shared = r[0], wbNames = r[1], raws = r[2];
    var sheets = raws.map(function (u8, si) {
      var doc = xmlOf(u8), rows = [], lineNumbers = [];
      var rs = elsByLocal(doc, 'row');
      for (var i = 0; i < rs.length; i++) {
        var cs = elsByLocal(rs[i], 'c'), row = [];
        for (var j = 0; j < cs.length; j++) {
          var c = cs[j], ci = colIdx(c.getAttribute('r')), t = c.getAttribute('t');
          var vEl = elsByLocal(c, 'v')[0];
          var isEl = elsByLocal(c, 'is')[0];
          var val = '';
          if (t === 'inlineStr' && isEl) {
            var ts = elsByLocal(isEl, 't');
            for (var k = 0; k < ts.length; k++) val += ts[k].textContent;
          } else if (vEl) {
            val = vEl.textContent;
            if (t === 's') val = shared[+val] != null ? shared[+val] : val;
            /* 数值型单元格（无 t 或 t="n"）还原为数字，与 xls 解析结果保持一致 */
            else if ((!t || t === 'n') && val !== '' && isFinite(+val)) val = +val;
          }
          if (ci > 512) throw new Error('工作表列数过多');
          row[ci] = val;
        }
        for (var q = 0; q < row.length; q++) if (row[q] == null) row[q] = '';
        const line = Number(rs[i].getAttribute('r'));
        lineNumbers.push(Number.isSafeInteger(line) && line > 0 ? line : rows.length + 1);
        rows.push(row);
      }
      return { name: wbNames[si] || ('工作表' + (si + 1)), rows: rows, lineNumbers: lineNumbers };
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
  if (![512,4096].includes(secSize) || miniSize !== 64 || nFat > buf.byteLength / secSize)
    throw new Error('工作簿扇区信息无效')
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
      if (out.length >= buf.byteLength / secSize) throw new Error('工作簿扇区链异常')
      out.push(s);
      s = FAT[s];
    }
    return out;
  }
  function readChain(start, size) {
    if (size > buf.byteLength) throw new Error('工作簿大小异常')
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
  if (wb.size > buf.byteLength) throw new Error('工作簿大小异常')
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
      if (avail < 1) throw new Error('工作簿字符串记录不完整')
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
    if (col > 512 || row > 5000) throw new Error('工作表行列过多')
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
        if (+idx>512) throw new Error('工作表列数过多');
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


export async function readSheets(file) {
  if (!/\.(xlsx?|csv)$/i.test(file.name) || file.size>10*1024*1024)
    throw new Error('请选择不超过 10 MB 的 Excel 或 CSV 文件')
  const buffer = await file.arrayBuffer()
  const kind = sniff(buffer)
  if (kind === 'zip') return parseXlsxFull(buffer)
  if (kind === 'ole') return parseXls(buffer)
  const text = new TextDecoder().decode(buffer)
  if (kind === 'html') return parseHtmlSheets(text)
  if (kind === 'xml') return parseXmlSheets(text)
  if (kind !== 'text') throw new Error('文件格式不受支持')
  return [{name:'CSV',rows:parseCSV(text)}]
}
