/**
 * 雙向符號轉換器與多語系織圖解析器
 * 支援：中文名稱/簡寫、日系符號(○×TFVA)、US/UK 英文縮寫、CrochetPARADE 語法
 */
(function (global) {
  const { STITCHES, LOOP_TARGETS, nextId } = global.CrochetStudio;

  function formatToken(tok, format) {
    const def = STITCHES[tok.stitch] || STITCHES.sc;
    const count = tok.count;
    const loopSuffix =
      tok.loopTarget === 'blo'
        ? format === 'us' || format === 'uk' || format === 'parade'
          ? ' (BLO)'
          : ' [內半針]'
        : tok.loopTarget === 'flo'
        ? format === 'us' || format === 'uk' || format === 'parade'
          ? ' (FLO)'
          : ' [外半針]'
        : '';

    switch (format) {
      case 'zh_block':
        return `${count} ${def.name}${loopSuffix}`;
      case 'zh_prose':
        return `${count} 針${def.name}${
          tok.loopTarget === 'blo' ? '（只挑內半針）' : tok.loopTarget === 'flo' ? '（只挑外半針）' : ''
        }`;
      case 'symbol':
        return `${count}${def.symbol}${loopSuffix}`;
      case 'us':
        return `${count} ${def.us}${loopSuffix}`;
      case 'uk':
        return `${count} ${def.uk}${loopSuffix}`;
      case 'parade': {
        const base = def.parade;
        const prefix = count > 1 ? `${count}` : '';
        const targetMod = tok.loopTarget === 'blo' ? '@B' : tok.loopTarget === 'flo' ? '@F' : '';
        return `${prefix}${base}${targetMod}`;
      }
      default:
        return `${count} ${def.name}`;
    }
  }

  function exportPattern(project, format) {
    const lines = [];
    for (const row of project.rows) {
      if (row.tokens.length === 0 && row.endAction === 'none') continue;
      const prefix =
        format === 'zh_prose'
          ? row.rowType === 'magic_ring'
            ? `第 ${row.index} 圈（魔術環起針）：`
            : row.rowType === 'round'
            ? `第 ${row.index} 圈：`
            : `第 ${row.index} 行：`
          : format === 'parade'
          ? ''
          : format === 'us' || format === 'uk'
          ? `${row.rowType === 'round' || row.rowType === 'magic_ring' ? 'Rnd' : 'Row'} ${row.index}: `
          : `${row.index}: `;

      let body = row.tokens.map((t) => formatToken(t, format)).join(format === 'zh_prose' ? '，' : ', ');
      if (row.rowType === 'magic_ring') {
        if (format === 'parade') body = `MR, ${body}`;
        else if (format === 'us' || format === 'uk') body = `MR: ${body}`;
        else if (format === 'symbol') body = `◎ ${body}`;
        else if (format === 'zh_block') body = `環起: ${body}`;
      }

      let endStr = '';
      if (row.endAction === 'turn') {
        if (format === 'zh_prose') endStr = '，翻面';
        else if (format === 'parade') endStr = '; turn';
        else endStr = ', turn';
      } else if (row.endAction === 'join') {
        if (format === 'zh_prose') endStr = '，引拔結束本圈';
        else if (format === 'parade') endStr = '; join';
        else endStr = ', join';
      } else if (row.endAction === 'fasten_off') {
        if (format === 'zh_prose') endStr = '，斷線收尾';
        else if (format === 'parade') endStr = '; fasten_off';
        else endStr = ', 縫合收尾';
      }

      lines.push(`${prefix}${body}${endStr}`);
    }
    return lines.join('\n');
  }

  // 別名對照表（支援直接輸入中文、英文、符號）
  const ALIAS_MAP = {
    鎖針: 'ch', 鎖: 'ch', ch: 'ch', '○': 'ch', o: 'ch', '0': 'ch',
    空針: 'turning_ch', 空: 'turning_ch', 立針: 'turning_ch', 立: 'turning_ch',
    短針: 'sc', 短: 'sc', sc: 'sc', x: 'sc', '×': 'sc', '+': 'sc',
    中長針: 'hdc', 中長: 'hdc', 中: 'hdc', hdc: 'hdc', t: 'hdc', '┬': 'hdc',
    長針: 'dc', 長: 'dc', dc: 'dc', f: 'dc', '┼': 'dc',
    長長針: 'tr', 長長: 'tr', tr: 'tr', e: 'tr',
    引拔針: 'slst', 引拔: 'slst', 引: 'slst', slst: 'slst', sl: 'slst', '●': 'slst',
    短針加針: 'sc_inc', 加針: 'sc_inc', 加: 'sc_inc', inc: 'sc_inc', v: 'sc_inc', '2sc': 'sc_inc',
    短針減針: 'sc_dec', 減針: 'sc_dec', 減: 'sc_dec', dec: 'sc_dec', a: 'sc_dec', sc2tog: 'sc_dec',
    長針加針: 'dc_inc', 長加: 'dc_inc', fv: 'dc_inc', '2dc': 'dc_inc',
    長針減針: 'dc_dec', 長減: 'dc_dec', fa: 'dc_dec', dc2tog: 'dc_dec',
    中長加針: 'hdc_inc', 中加: 'hdc_inc', tv: 'hdc_inc', '2hdc': 'hdc_inc',
    空一針: 'skip', 跳針: 'skip', 跳: 'skip', sk: 'skip', skip: 'skip', '↷': 'skip',
    棗形針: 'puff', 棗: 'puff', puff: 'puff', '⬯': 'puff',
    爆米花針: 'popcorn', 爆米花: 'popcorn', popcorn: 'popcorn', pop: 'popcorn', '✿': 'popcorn',
    狗牙針: 'picot', 狗牙: 'picot', picot: 'picot', '▲': 'picot',
  };

  /**
   * 展開括號重複，例如 `(1短, 1加)*6` -> `1短, 1加, 1短, 1加...`
   */
  function expandRepeats(line) {
    return line.replace(/\(([^)]+)\)\s*[*×x]\s*(\d+)/gi, (_, inner, timesStr) => {
      const times = Math.min(36, Math.max(1, parseInt(timesStr, 10) || 1));
      return Array(times).fill(inner).join(', ');
    });
  }

  /**
   * 將純文字織圖解析成 PatternRow[]
   */
  function parseTextToRows(rawText, defaultColor = 'sky') {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));

    const rows = [];
    const errors = [];

    lines.forEach((origLine, idx) => {
      let line = origLine;
      // 移除開頭行號例如 "0:", "Row 1:", "R2:"
      line = line.replace(/^(?:row|rnd|r)?\s*\d+\s*[:：.]\s*/i, '');

      let isMagicRing = false;
      if (/^(?:環起|魔術環|mr|◎)\s*[:：,]?\s*/i.test(line)) {
        isMagicRing = true;
        line = line.replace(/^(?:環起|魔術環|mr|◎)\s*[:：,]?\s*/i, '');
      }

      let endAction = 'none';
      if (/[,;\s]*(?:turn|翻面)\s*$/i.test(line)) {
        endAction = 'turn';
        line = line.replace(/[,;\s]*(?:turn|翻面)\s*$/i, '');
      } else if (/[,;\s]*(?:join|引拔結束|換圈)\s*$/i.test(line)) {
        endAction = 'join';
        line = line.replace(/[,;\s]*(?:join|引拔結束|換圈)\s*$/i, '');
      } else if (/[,;\s]*(?:fasten_off|縫合|斷線|收尾)\s*$/i.test(line)) {
        endAction = 'fasten_off';
        line = line.replace(/[,;\s]*(?:fasten_off|縫合|斷線|收尾)\s*$/i, '');
      }

      line = expandRepeats(line);
      const parts = line.split(/[,，;；]+/).map((s) => s.trim()).filter(Boolean);
      const tokens = [];

      for (const part of parts) {
        let loopTarget = 'both';
        let cleanPart = part;
        if (/@b|\bblo\b|內半針/i.test(cleanPart)) {
          loopTarget = 'blo';
          cleanPart = cleanPart.replace(/@b|\(?blo\)?|\[?內半針\]?/gi, '').trim();
        } else if (/@f|\bflo\b|外半針/i.test(cleanPart)) {
          loopTarget = 'flo';
          cleanPart = cleanPart.replace(/@f|\(?flo\)?|\[?外半針\]?/gi, '').trim();
        }

        // 支援同段內空白分隔的多針法，例如 "1空 9短"
        const subParts = cleanPart.match(/(\d*\s*[a-zA-Z\u4e00-\u9fa5○×┼┬●⬯✿▲↷+]+)/g) || [cleanPart];
        for (const sp of subParts) {
          const m = sp.trim().match(/^(\d+)?\s*(.+)$/);
          if (!m) continue;
          const count = m[1] ? Math.max(1, parseInt(m[1], 10)) : 1;
          const rawKey = m[2].trim().toLowerCase().replace(/\s+/g, '');
          const stitchId = ALIAS_MAP[rawKey];
          if (!stitchId) {
            errors.push(`第 ${idx} 行無法辨識「${sp.trim()}」`);
          } else {
            // 若和上一個 token 相同則合併
            const last = tokens[tokens.length - 1];
            if (last && last.stitch === stitchId && last.loopTarget === loopTarget) {
              last.count += count;
            } else {
              tokens.push({
                id: nextId('tok'),
                stitch: stitchId,
                count,
                loopTarget,
                colorId: defaultColor,
              });
            }
          }
        }
      }

      const rowType = isMagicRing
        ? 'magic_ring'
        : idx === 0 && tokens.every((t) => t.stitch === 'ch' || t.stitch === 'turning_ch')
        ? 'foundation'
        : isMagicRing || endAction === 'join' || (rows[0] && rows[0].rowType === 'magic_ring')
        ? 'round'
        : 'flat';

      rows.push({
        id: nextId('row'),
        index: idx,
        rowType,
        endAction,
        tokens,
      });
    });

    if (rows.length === 0) {
      rows.push({
        id: nextId('row'),
        index: 0,
        rowType: 'foundation',
        endAction: 'none',
        tokens: [],
      });
    }

    return { rows, errors };
  }

  global.CrochetStudio = global.CrochetStudio || {};
  global.CrochetStudio.exportPattern = exportPattern;
  global.CrochetStudio.parseTextToRows = parseTextToRows;
})(window);
