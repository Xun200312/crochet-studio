/**
 * 即時 3D 立體毛線 & 2D 符號圖解渲染器
 * 支援滑鼠拖曳旋轉、滾輪縮放、點擊針目雙向連動、張力熱圖、鉤針游標與逐針重播。
 */
(function (global) {
  const { YARN_COLORS } = global.CrochetStudio;

  function getColorInfo(colorId) {
    return YARN_COLORS.find((c) => c.id === colorId) || YARN_COLORS[2];
  }

  function strainToColor(strain) {
    if (strain > 0.25) return { hex: '#F06A6A', shade: '#B53838' }; // 拉扯過緊
    if (strain > 0.12) return { hex: '#F6B85E', shade: '#C48128' }; // 略緊
    if (strain < -0.18) return { hex: '#6BA7F2', shade: '#396EB5' }; // 過鬆擠壓
    return { hex: '#6FD19E', shade: '#3C9B6B' }; // 張力平衡
  }

  function project3D(x, y, z, cam, width, height) {
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const cosX = Math.cos(cam.pitch);
    const sinX = Math.sin(cam.pitch);

    // 繞 Y 軸旋轉
    const x1 = x * cosY - z * sinY;
    const z1 = x * sinY + z * cosY;
    // 繞 X 軸旋轉
    const y2 = y * cosX - z1 * sinX;
    const z2 = y * sinX + z1 * cosX;

    const fov = 720;
    const depth = Math.max(120, fov + z2);
    const persp = (fov / depth) * cam.zoom;

    return {
      sx: width * 0.5 + cam.panX + x1 * persp,
      sy: height * 0.5 + cam.panY + y2 * persp,
      depth: z2,
      scale: persp,
    };
  }

  function drawCapsule(ctx, x1, y1, x2, y2, thickness, color, shade, isHighlighted) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    ctx.save();
    ctx.lineCap = 'round';

    if (isHighlighted) {
      ctx.strokeStyle = 'rgba(255, 196, 61, 0.75)';
      ctx.lineWidth = thickness + 7;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 陰影邊框（手作線條立體感）
    ctx.strokeStyle = shade;
    ctx.lineWidth = thickness + 2.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // 主毛線體
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // 毛線高光紋理（偏移一點點製造立體股線感）
    ctx.strokeStyle = 'rgba(255,255,255,0.42)';
    ctx.lineWidth = Math.max(1.2, thickness * 0.28);
    ctx.beginPath();
    ctx.moveTo(x1 + nx * thickness * 0.18, y1 + ny * thickness * 0.18);
    ctx.lineTo(x2 + nx * thickness * 0.18, y2 + ny * thickness * 0.18);
    ctx.stroke();

    ctx.restore();
  }

  function drawStitchCrown(ctx, p, n, camScale, color, shade, isHighlighted, showLabels, latestPulse) {
    const r = Math.max(4, 6.2 * camScale) * latestPulse;
    ctx.save();

    if (isHighlighted) {
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 208, 70, 0.55)';
      ctx.fill();
    }

    if (n.def.isPuffy) {
      // 棗形針/爆米花針：立體小圓球簇
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r * 1.45, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = shade;
      ctx.stroke();
    } else if (n.stitch === 'ch' || n.stitch === 'turning_ch') {
      // 鎖針：小橢圓環
      ctx.beginPath();
      ctx.ellipse(p.sx, p.sy, r * 1.15, r * 0.72, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = shade;
      ctx.stroke();
    } else {
      // 標準針目頂部 V 字鎖辮（方便新手辨識下一行要挑的針目！）
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = shade;
      ctx.stroke();

      // 內半針/外半針提示小線條
      ctx.beginPath();
      ctx.moveTo(p.sx - r * 0.5, p.sy - r * 0.15);
      ctx.lineTo(p.sx, p.sy + r * 0.35);
      ctx.lineTo(p.sx + r * 0.5, p.sy - r * 0.15);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }

    if (showLabels && camScale > 0.55) {
      ctx.fillStyle = '#4E3824';
      ctx.font = `bold ${Math.round(10 * Math.min(1.2, camScale))}px "Noto Sans TC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(n.def.shortName, p.sx, p.sy - r - 4);
    }

    ctx.restore();
  }

  function drawHookCursor(ctx, p, timeMs) {
    const pulse = 1 + Math.sin(timeMs * 0.006) * 0.16;
    ctx.save();
    // 目標針目發光圈
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, 13 * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = '#FF7A59';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 可愛小鉤針圖示指向目標針目
    const hx = p.sx + 18;
    const hy = p.sy - 20 - Math.sin(timeMs * 0.006) * 3;
    ctx.translate(hx, hy);
    ctx.rotate(-0.65);

    // 鉤針木柄
    ctx.fillStyle = '#D99B66';
    ctx.strokeStyle = '#6E4726';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-3, -24, 6, 20, 3);
    ctx.fill();
    ctx.stroke();

    // 金屬針頭與鉤槽
    ctx.strokeStyle = '#7D8B99';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(0, 10);
    ctx.arc(-3, 10, 3, 0, Math.PI * 1.15);
    ctx.stroke();
    ctx.restore();

    // 小提示文字
    ctx.save();
    ctx.font = 'bold 11px "Noto Sans TC", sans-serif';
    ctx.fillStyle = '#D84E32';
    ctx.textAlign = 'left';
    ctx.fillText('下一針接這', p.sx + 20, p.sy - 2);
    ctx.restore();
  }

  function drawQuestSilhouette(ctx, questId, width, height, cam) {
    if (!questId || questId === 'sketch_demo' || questId === 'free') return;
    ctx.save();
    ctx.strokeStyle = 'rgba(122, 92, 62, 0.25)';
    ctx.fillStyle = 'rgba(174, 198, 255, 0.08)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);

    const center = project3D(0, 0, 0, cam, width, height);
    if (questId === 'coaster_square') {
      const w = 210 * cam.zoom;
      const h = 140 * cam.zoom;
      ctx.beginPath();
      ctx.roundRect(center.sx - w / 2, center.sy - h / 2, w, h, 12);
      ctx.fill();
      ctx.stroke();
    } else if (questId === 'magic_circle' || questId === 'amigurumi_bowl') {
      const rad = 110 * cam.zoom;
      ctx.beginPath();
      ctx.ellipse(center.sx, center.sy, rad, rad * Math.max(0.35, Math.abs(Math.cos(cam.pitch))), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function render3D(ctx, width, height, graph, options) {
    const {
      cam,
      tensionMode = false,
      showLabels = false,
      highlightTokenId = null,
      selectedNodeId = null,
      replayLimit = Infinity,
      questId = null,
      nowMs = performance.now(),
    } = options;

    ctx.clearRect(0, 0, width, height);

    // 淡雅方格紙背景
    drawPaperGrid(ctx, width, height);
    drawQuestSilhouette(ctx, questId, width, height, cam);

    const visibleNodes = graph.nodes.filter((n) => n.isAnchor || n.orderIndex < replayLimit);
    if (visibleNodes.length === 0) {
      drawEmptyHint(ctx, width, height);
      return [];
    }

    const projected = new Map();
    for (const n of visibleNodes) {
      projected.set(n.id, project3D(n.x, n.y, n.z, cam, width, height));
    }

    // 收集繪製元素並按深度排序（Painter's Algorithm）
    const drawItems = [];

    for (const n of visibleNodes) {
      if (n.isAnchor) continue;
      const p = projected.get(n.id);
      if (!p) continue;

      const isLatest = replayLimit < Infinity && n.orderIndex === replayLimit - 1;
      const pulse = isLatest ? 1.25 : 1.0;

      const cInfo = tensionMode ? strainToColor(n.strain) : getColorInfo(n.colorId);
      const isHighlighted =
        (highlightTokenId && n.tokenId === highlightTokenId) ||
        (selectedNodeId && n.id === selectedNodeId);

      // 1. 畫垂直針腳（連向父底針）
      for (const pid of n.parentIds) {
        const pn = graph.nodeMap.get(pid);
        const pp = projected.get(pid);
        if (!pn || !pp) continue;
        const avgDepth = (p.depth + pp.depth) * 0.5;
        drawItems.push({
          depth: avgDepth - 0.5,
          draw: () => {
            if (n.def.isSkip) {
              // 跳針用虛線拱弧表示
              ctx.save();
              ctx.strokeStyle = '#A08B74';
              ctx.lineWidth = 1.6;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              ctx.moveTo(pp.sx, pp.sy);
              ctx.lineTo(p.sx, p.sy);
              ctx.stroke();
              ctx.restore();
            } else {
              const thick = Math.max(3, (n.stitch === 'dc' || n.stitch === 'tr' ? 5.5 : 6.8) * p.scale);
              drawCapsule(ctx, pp.sx, pp.sy, p.sx, p.sy, thick, cInfo.hex, cInfo.shade, isHighlighted);
            }
          },
        });
      }

      // 2. 畫同排相鄰毛線（連向前一針）
      if (n.prevInRowId) {
        const prevN = graph.nodeMap.get(n.prevInRowId);
        const prevP = projected.get(n.prevInRowId);
        if (prevN && prevP) {
          drawItems.push({
            depth: (p.depth + prevP.depth) * 0.5 - 0.2,
            draw: () => {
              const thick = Math.max(2.6, 5.2 * p.scale);
              drawCapsule(ctx, prevP.sx, prevP.sy, p.sx, p.sy, thick, cInfo.hex, cInfo.shade, isHighlighted);
            },
          });
        }
      }

      // 3. 畫針目頂部冠狀環
      drawItems.push({
        depth: p.depth + 0.5,
        node: n,
        screenPos: p,
        draw: () => {
          if (!n.def.isSkip) {
            drawStitchCrown(ctx, p, n, p.scale, cInfo.hex, cInfo.shade, isHighlighted, showLabels, pulse);
          }
        },
      });
    }

    drawItems.sort((a, b) => b.depth - a.depth);
    for (const item of drawItems) {
      item.draw();
    }

    // 畫魔術環中心小標記
    for (const n of visibleNodes) {
      if (n.isAnchor) {
        const p = projected.get(n.id);
        if (p) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, 6 * p.scale, 0, Math.PI * 2);
          ctx.strokeStyle = '#8C6239';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 畫「下一針接這裡」鉤針游標
    if (replayLimit === Infinity && graph.nextTargetNode) {
      const tp = projected.get(graph.nextTargetNode.id);
      if (tp) {
        drawHookCursor(ctx, tp, nowMs);
      }
    }

    // 回傳可點擊熱區清單（由近到遠）
    return visibleNodes
      .filter((n) => !n.isAnchor && projected.has(n.id))
      .map((n) => ({
        node: n,
        sx: projected.get(n.id).sx,
        sy: projected.get(n.id).sy,
        depth: projected.get(n.id).depth,
        r: Math.max(10, 11 * projected.get(n.id).scale),
      }))
      .sort((a, b) => a.depth - b.depth);
  }

  const CHART_ROW_COLORS = [
    '#0E6B38', // Row 0: 深森林綠
    '#27348B', // Row 1: 深靛藍
    '#EA5E24', // Row 2: 暖橘紅
    '#6E2C8B', // Row 3: 紫羅蘭
    '#2E3236', // Row 4: 炭灰黑
    '#15728A', // Row 5: 湖水藍
  ];

  /**
   * 建立標準 2D 鉤針圖解幾何佈局（片鉤整齊正交排列＋立針垂直堆疊＋行號箭頭；圈鉤徑向展開）
   */
  function compute2DChartLayout(graph) {
    const stitchNodes = graph.nodes.filter((n) => !n.isAnchor);
    if (stitchNodes.length === 0) {
      return { items: [], rowArrows: [], ringCenters: [], bounds: { minX: -50, maxX: 50, minY: -50, maxY: 50 } };
    }

    const isRoundProject = graph.rowSummaries.some((r) => r.isRound || r.rowType === 'magic_ring');
    const items = [];
    const rowArrows = [];
    const ringCenters = [];

    if (!isRoundProject) {
      const CELL_W = 24;
      const CHAIN_H = 14;
      const ROW_GAP = 4;
      const posMap = new Map(); // nodeId -> { x, topY, bottomY }

      let currentBottomY = 0;
      let prevRowMinX = 0;
      let prevRowMaxX = 0;

      for (let rIdx = 0; rIdx < graph.rowSummaries.length; rIdx++) {
        const summary = graph.rowSummaries[rIdx];
        const rowNodes = stitchNodes.filter((n) => n.rowIndex === rIdx);
        if (rowNodes.length === 0) continue;

        const color = CHART_ROW_COLORS[rIdx % CHART_ROW_COLORS.length];

        if (summary.rowType === 'foundation') {
          const topY = currentBottomY - CHAIN_H;
          const midY = (currentBottomY + topY) * 0.5;
          const xs = [];
          rowNodes.forEach((n, idx) => {
            const x = idx * CELL_W;
            xs.push(x);
            posMap.set(n.id, { x, topY, bottomY: currentBottomY });
            items.push({
              node: n,
              kind: 'chain_horiz',
              x,
              y: midY,
              w: CELL_W * 0.88,
              h: CHAIN_H * 0.62,
              color,
            });
          });
          prevRowMinX = xs.length ? Math.min(...xs) : 0;
          prevRowMaxX = xs.length ? Math.max(...xs) : 0;
          rowArrows.push({
            rowIdx: rIdx,
            dir: 1,
            x: prevRowMinX - CELL_W * 0.85,
            y: midY,
          });
          currentBottomY = topY - ROW_GAP;
          continue;
        }

        // 只將「行首連續的空針 / 鎖針」視為起立針垂直堆疊；行中的鎖針留在主針目列內
        const turnNodes = [];
        const mainNodes = [];
        let stillLeadingTurn = true;
        for (const n of rowNodes) {
          if (stillLeadingTurn && (n.def.isTurningChain || n.stitch === 'ch')) {
            turnNodes.push(n);
          } else {
            stillLeadingTurn = false;
            mainNodes.push(n);
          }
        }

        const maxH = mainNodes.reduce((m, n) => Math.max(m, n.def.height), 1.0);
        const rowH = Math.max(26, turnNodes.length * 16, Math.round(maxH * 28));
        const topY = currentBottomY - rowH;
        const dir = summary.flatDirection || 1; // +1 向右, -1 向左

        // 計算每個主針目的 X 座標
        let fallbackIdx = 0;
        const placedMainXs = [];

        mainNodes.forEach((n) => {
          let x = null;
          if (n.parentIds.length > 0) {
            const parents = n.parentIds.map((pid) => posMap.get(pid)).filter(Boolean);
            if (parents.length > 0) {
              x = parents.reduce((s, p) => s + p.x, 0) / parents.length;
              // 若為加針 V 字分岔，左右錯開一點呈現優雅 V 字
              if (n.sharePrevParent) {
                x += dir * 6.5;
              } else if (n.def.producesTop === 2 && n.def.consumesBase === 1) {
                x -= dir * 6.5;
              }
            }
          }
          if (x === null) {
            // 若沒有對應底針，延續前一針的橫向方向往外排
            const lastX = placedMainXs.length > 0 ? placedMainXs[placedMainXs.length - 1] : (dir === 1 ? prevRowMinX - CELL_W : prevRowMaxX + CELL_W);
            x = lastX + dir * CELL_W;
            fallbackIdx += 1;
          }

          // 若同底針父節點有各自 X（如減針），保留左右腳底座標
          let legLeftX = x;
          let legRightX = x;
          if (n.parentIds.length === 2) {
            const p0 = posMap.get(n.parentIds[0]);
            const p1 = posMap.get(n.parentIds[1]);
            if (p0 && p1) {
              legLeftX = p0.x;
              legRightX = p1.x;
            }
          } else if (n.sharePrevParent && n.parentIds[0] && posMap.get(n.parentIds[0])) {
            legLeftX = posMap.get(n.parentIds[0]).x;
            legRightX = legLeftX;
          } else if (n.def.producesTop === 2 && n.def.consumesBase === 1 && n.parentIds[0] && posMap.get(n.parentIds[0])) {
            legLeftX = posMap.get(n.parentIds[0]).x;
            legRightX = legLeftX;
          }

          posMap.set(n.id, { x, topY, bottomY: currentBottomY });
          placedMainXs.push(x);

          items.push({
            node: n,
            kind: n.stitch === 'ch' ? 'chain_horiz' : n.stitch,
            x,
            y: (topY + currentBottomY) * 0.5,
            topY,
            bottomY: currentBottomY,
            legLeftX,
            legRightX,
            w: CELL_W * 0.72,
            h: n.stitch === 'ch' ? CHAIN_H * 0.72 : rowH,
            color,
          });
        });

        // 排列本行開頭的起立空針（若剛換行還沒鉤主針，沿用上一行邊界座標）
        const minMainX = placedMainXs.length > 0 ? Math.min(...placedMainXs) : prevRowMinX;
        const maxMainX = placedMainXs.length > 0 ? Math.max(...placedMainXs) : prevRowMaxX;
        const turnX = dir === 1 ? minMainX - CELL_W * 0.85 : maxMainX + CELL_W * 0.85;

        if (turnNodes.length > 0) {
          const stepH = rowH / turnNodes.length;
          turnNodes.forEach((tn, idx) => {
            const cy = currentBottomY - stepH * (idx + 0.5);
            posMap.set(tn.id, { x: turnX, topY: cy - stepH * 0.45, bottomY: cy + stepH * 0.45 });
            items.push({
              node: tn,
              kind: 'chain_vert',
              x: turnX,
              y: cy,
              w: Math.min(11, stepH * 0.52),
              h: Math.max(9, stepH * 0.82),
              color,
            });
          });
        }

        prevRowMinX = minMainX;
        prevRowMaxX = maxMainX;

        // 方向箭頭放在起針側（不顯示多餘數字）
        const arrowX =
          dir === 1
            ? (turnNodes.length > 0 ? turnX : minMainX) - CELL_W * 0.85
            : (turnNodes.length > 0 ? turnX : maxMainX) + CELL_W * 0.85;

        rowArrows.push({
          rowIdx: rIdx,
          dir,
          x: arrowX,
          y: (topY + currentBottomY) * 0.5,
        });

        currentBottomY = topY - ROW_GAP;
      }
    } else {
      // 圈鉤 / 魔術環：沿徑向朝外擺放標準向量符號
      for (const n of graph.nodes) {
        if (n.isAnchor) {
          ringCenters.push({ x: n.x, y: n.y });
        }
      }
      stitchNodes.forEach((n) => {
        const color = CHART_ROW_COLORS[n.rowIndex % CHART_ROW_COLORS.length];
        const parent = n.parentIds.length > 0 ? graph.nodeMap.get(n.parentIds[0]) : null;
        const dx = parent ? n.x - parent.x : n.x;
        const dy = parent ? n.y - parent.y : n.y;
        const angle = Math.atan2(dy, dx) + Math.PI * 0.5;
        const h = Math.max(18, n.def.height * 22);
        items.push({
          node: n,
          kind: n.stitch === 'ch' || n.stitch === 'turning_ch' ? 'chain_vert' : n.stitch,
          x: n.x,
          y: n.y,
          topY: -h * 0.5,
          bottomY: h * 0.5,
          legLeftX: 0,
          legRightX: 0,
          w: 16,
          h,
          angle,
          isPolar: true,
          color,
        });
      });
    }

    // 計算精準邊界並置中
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const it of items) {
      minX = Math.min(minX, it.x - 16);
      maxX = Math.max(maxX, it.x + 16);
      minY = Math.min(minY, (it.topY ?? it.y - 14) - 8);
      maxY = Math.max(maxY, (it.bottomY ?? it.y + 14) + 8);
    }
    for (const ar of rowArrows) {
      minX = Math.min(minX, ar.x - 28);
      maxX = Math.max(maxX, ar.x + 28);
    }
    if (minX === Infinity) {
      minX = -50; maxX = 50; minY = -50; maxY = 50;
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    for (const it of items) {
      it.x -= cx;
      it.y -= cy;
      if (it.topY !== undefined) it.topY -= cy;
      if (it.bottomY !== undefined) it.bottomY -= cy;
      if (!it.isPolar && it.legLeftX !== undefined) {
        it.legLeftX -= cx;
        it.legRightX -= cx;
      }
    }
    for (const ar of rowArrows) {
      ar.x -= cx;
      ar.y -= cy;
    }
    for (const rc of ringCenters) {
      rc.x -= cx;
      rc.y -= cy;
    }

    return {
      items,
      rowArrows,
      ringCenters,
      bounds: {
        minX: minX - cx,
        maxX: maxX - cx,
        minY: minY - cy,
        maxY: maxY - cy,
        width: maxX - minX,
        height: maxY - minY,
      },
    };
  }

  /**
   * 在 Canvas 上繪製標準向量鉤針符號
   */
  function drawVectorSymbol(ctx, it, isHighlighted) {
    ctx.save();
    if (isHighlighted) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 208, 70, 0.5)';
      ctx.beginPath();
      ctx.arc(it.x, it.y, Math.max(13, it.w * 0.85), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.strokeStyle = it.color;
    ctx.fillStyle = it.color;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (it.isPolar) {
      ctx.translate(it.x, it.y);
      ctx.rotate(it.angle || 0);
      drawSymbolGeometry(ctx, { ...it, x: 0, y: 0, topY: -it.h * 0.5, bottomY: it.h * 0.5, legLeftX: 0, legRightX: 0 });
    } else {
      drawSymbolGeometry(ctx, it);
    }

    ctx.restore();
  }

  function drawSymbolGeometry(ctx, it) {
    const x = it.x;
    const y = it.y;
    const topY = it.topY !== undefined ? it.topY : y - it.h * 0.5;
    const botY = it.bottomY !== undefined ? it.bottomY : y + it.h * 0.5;
    const halfBar = Math.min(8.5, it.w * 0.44);

    switch (it.kind) {
      case 'chain_horiz': {
        ctx.beginPath();
        ctx.ellipse(x, y, it.w * 0.46, it.h * 0.48, -0.06, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'chain_vert': {
        ctx.beginPath();
        ctx.ellipse(x, y, it.w * 0.42, it.h * 0.48, 0.14, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'sc':
      case 'sc_inc': {
        // 標準短針 ×
        const r = Math.min(8, it.h * 0.34);
        ctx.beginPath();
        ctx.moveTo(x - r, y - r);
        ctx.lineTo(x + r, y + r);
        ctx.moveTo(x + r, y - r);
        ctx.lineTo(x - r, y + r);
        ctx.stroke();
        break;
      }
      case 'sc_dec': {
        // 短針減針 ʌ + 小橫槓
        const lx = it.legLeftX ?? x - 7;
        const rx = it.legRightX ?? x + 7;
        ctx.beginPath();
        ctx.moveTo(lx, botY - 2);
        ctx.lineTo(x, topY + 2);
        ctx.lineTo(rx, botY - 2);
        ctx.moveTo(x - 6, topY + 2);
        ctx.lineTo(x + 6, topY + 2);
        ctx.stroke();
        break;
      }
      case 'slst': {
        ctx.beginPath();
        ctx.ellipse(x, y, 4.5, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'hdc':
      case 'hdc_inc': {
        const bx = it.legLeftX !== undefined ? it.legLeftX : x;
        ctx.beginPath();
        ctx.moveTo(bx, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(x - halfBar, topY + 1);
        ctx.lineTo(x + halfBar, topY + 1);
        ctx.stroke();
        break;
      }
      case 'dc':
      case 'dc_inc': {
        const bx = it.legLeftX !== undefined ? it.legLeftX : x;
        const midX = (bx + x) * 0.5;
        const midY = (botY + topY) * 0.5;
        ctx.beginPath();
        ctx.moveTo(bx, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(x - halfBar, topY + 1);
        ctx.lineTo(x + halfBar, topY + 1);
        // 單斜線（長針標誌）
        ctx.moveTo(midX - 5.5, midY - 4.5);
        ctx.lineTo(midX + 5.5, midY + 4.5);
        ctx.stroke();
        break;
      }
      case 'dc_dec': {
        const lx = it.legLeftX ?? x - 8;
        const rx = it.legRightX ?? x + 8;
        ctx.beginPath();
        ctx.moveTo(lx, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(rx, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(x - halfBar, topY + 1);
        ctx.lineTo(x + halfBar, topY + 1);
        const midY = (botY + topY) * 0.52;
        ctx.moveTo((lx + x) * 0.5 - 4, midY - 3.5);
        ctx.lineTo((lx + x) * 0.5 + 4, midY + 3.5);
        ctx.moveTo((rx + x) * 0.5 - 4, midY - 3.5);
        ctx.lineTo((rx + x) * 0.5 + 4, midY + 3.5);
        ctx.stroke();
        break;
      }
      case 'tr': {
        const bx = it.legLeftX !== undefined ? it.legLeftX : x;
        const hSpan = botY - topY;
        ctx.beginPath();
        ctx.moveTo(bx, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(x - halfBar, topY + 1);
        ctx.lineTo(x + halfBar, topY + 1);
        // 兩條斜線（長長針標誌）
        ctx.moveTo(x - 5.5, topY + hSpan * 0.38 - 4);
        ctx.lineTo(x + 5.5, topY + hSpan * 0.38 + 4);
        ctx.moveTo(x - 5.5, topY + hSpan * 0.62 - 4);
        ctx.lineTo(x + 5.5, topY + hSpan * 0.62 + 4);
        ctx.stroke();
        break;
      }
      case 'puff':
      case 'popcorn': {
        ctx.beginPath();
        ctx.ellipse(x, y, 6.5, Math.max(10, (botY - topY) * 0.44), 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, topY + 2);
        ctx.lineTo(x, botY - 2);
        ctx.stroke();
        break;
      }
      case 'picot': {
        ctx.beginPath();
        ctx.arc(x, y - 3, 4.5, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'skip': {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(x, y, 6, Math.PI, 0);
        ctx.stroke();
        ctx.restore();
        break;
      }
      default: {
        ctx.beginPath();
        ctx.moveTo(x, botY - 1);
        ctx.lineTo(x, topY + 1);
        ctx.moveTo(x - halfBar, topY + 1);
        ctx.lineTo(x + halfBar, topY + 1);
        ctx.stroke();
      }
    }
  }

  /**
   * 2D 標準鉤針符號圖解渲染（完全對應專業織圖符號與行號箭頭）
   */
  function render2DChart(ctx, width, height, graph, options) {
    const { cam, highlightTokenId = null, selectedNodeId = null, useRowColors = true } = options;
    ctx.clearRect(0, 0, width, height);
    drawPaperGrid(ctx, width, height);

    const layout = compute2DChartLayout(graph);
    if (layout.items.length === 0) {
      drawEmptyHint(ctx, width, height);
      return [];
    }

    const scale = cam.zoom * 1.15;
    const cx = width * 0.5 + cam.panX;
    const cy = height * 0.5 + cam.panY;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // 畫魔術環中心小圓
    for (const rc of layout.ringCenters) {
      ctx.save();
      ctx.strokeStyle = '#8C6239';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rc.x, rc.y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const hits = [];
    for (const it of layout.items) {
      const n = it.node;
      const isHighlighted =
        (highlightTokenId && n.tokenId === highlightTokenId) ||
        (selectedNodeId && n.id === selectedNodeId);
      const drawItem = useRowColors ? it : { ...it, color: getColorInfo(n.colorId).shade };
      drawVectorSymbol(ctx, drawItem, isHighlighted);
      hits.push({
        node: n,
        sx: cx + it.x * scale,
        sy: cy + it.y * scale,
        r: Math.max(10, 12 * scale),
      });
    }

    // 畫起針方向箭頭（僅顯示 → / ←，不加多餘數字）
    ctx.save();
    ctx.fillStyle = '#B83932';
    ctx.strokeStyle = '#B83932';
    ctx.lineWidth = 2;
    ctx.font = 'bold 16px "Noto Sans TC", sans-serif';
    ctx.textBaseline = 'middle';
    for (const ar of layout.rowArrows) {
      ctx.textAlign = ar.dir === 1 ? 'right' : 'left';
      const txt = ar.dir === 1 ? '→' : '←';
      ctx.fillText(txt, ar.x, ar.y);
    }
    ctx.restore();

    ctx.restore();
    return hits;
  }

  function exportChartToSvg(graph) {
    const layout = compute2DChartLayout(graph);
    if (layout.items.length === 0) return '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"></svg>';

    const b = layout.bounds;
    const pad = 44;
    const w = Math.max(260, Math.round(b.width + pad * 2));
    const h = Math.max(200, Math.round(b.height + pad * 2));
    const ox = -b.minX + pad;
    const oy = -b.minY + pad;

    const elems = [];

    for (const it of layout.items) {
      const x = it.x + ox;
      const y = it.y + oy;
      const topY = (it.topY !== undefined ? it.topY : it.y - it.h * 0.5) + oy;
      const botY = (it.bottomY !== undefined ? it.bottomY : it.y + it.h * 0.5) + oy;
      const halfBar = Math.min(8.5, it.w * 0.44);
      const col = it.color;
      const wrapOpen = it.isPolar ? `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${((it.angle || 0) * 180 / Math.PI).toFixed(1)})">` : '';
      const wrapClose = it.isPolar ? '</g>' : '';
      const lx = it.isPolar ? 0 : x;
      const ly = it.isPolar ? 0 : y;
      const lTop = it.isPolar ? -it.h * 0.5 : topY;
      const lBot = it.isPolar ? it.h * 0.5 : botY;
      const legL = it.isPolar ? 0 : (it.legLeftX !== undefined ? it.legLeftX + ox : lx);
      const legR = it.isPolar ? 0 : (it.legRightX !== undefined ? it.legRightX + ox : lx);

      let shape = '';
      if (it.kind === 'chain_horiz') {
        shape = `<ellipse cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" rx="${(it.w * 0.46).toFixed(1)}" ry="${(it.h * 0.48).toFixed(1)}" fill="none" stroke="${col}" stroke-width="2.2"/>`;
      } else if (it.kind === 'chain_vert') {
        shape = `<ellipse cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" rx="${(it.w * 0.42).toFixed(1)}" ry="${(it.h * 0.48).toFixed(1)}" transform="rotate(8 ${lx.toFixed(1)} ${ly.toFixed(1)})" fill="none" stroke="${col}" stroke-width="2.2"/>`;
      } else if (it.kind === 'sc' || it.kind === 'sc_inc') {
        const r = Math.min(8, it.h * 0.34);
        shape = `<path d="M${(lx - r).toFixed(1)} ${(ly - r).toFixed(1)} L${(lx + r).toFixed(1)} ${(ly + r).toFixed(1)} M${(lx + r).toFixed(1)} ${(ly - r).toFixed(1)} L${(lx - r).toFixed(1)} ${(ly + r).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`;
      } else if (it.kind === 'hdc' || it.kind === 'hdc_inc') {
        shape = `<path d="M${legL.toFixed(1)} ${(lBot - 1).toFixed(1)} L${lx.toFixed(1)} ${(lTop + 1).toFixed(1)} M${(lx - halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} L${(lx + halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`;
      } else if (it.kind === 'dc' || it.kind === 'dc_inc') {
        const midX = (legL + lx) * 0.5;
        const midY = (lBot + lTop) * 0.5;
        shape = `<path d="M${legL.toFixed(1)} ${(lBot - 1).toFixed(1)} L${lx.toFixed(1)} ${(lTop + 1).toFixed(1)} M${(lx - halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} L${(lx + halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} M${(midX - 5.5).toFixed(1)} ${(midY - 4.5).toFixed(1)} L${(midX + 5.5).toFixed(1)} ${(midY + 4.5).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`;
      } else if (it.kind === 'tr') {
        const hSpan = lBot - lTop;
        shape = `<path d="M${legL.toFixed(1)} ${(lBot - 1).toFixed(1)} L${lx.toFixed(1)} ${(lTop + 1).toFixed(1)} M${(lx - halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} L${(lx + halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} M${(lx - 5.5).toFixed(1)} ${(lTop + hSpan * 0.38 - 4).toFixed(1)} L${(lx + 5.5).toFixed(1)} ${(lTop + hSpan * 0.38 + 4).toFixed(1)} M${(lx - 5.5).toFixed(1)} ${(lTop + hSpan * 0.62 - 4).toFixed(1)} L${(lx + 5.5).toFixed(1)} ${(lTop + hSpan * 0.62 + 4).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`;
      } else if (it.kind === 'sc_dec' || it.kind === 'dc_dec') {
        shape = `<path d="M${legL.toFixed(1)} ${(lBot - 1).toFixed(1)} L${lx.toFixed(1)} ${(lTop + 1).toFixed(1)} M${legR.toFixed(1)} ${(lBot - 1).toFixed(1)} L${lx.toFixed(1)} ${(lTop + 1).toFixed(1)} M${(lx - halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)} L${(lx + halfBar).toFixed(1)} ${(lTop + 1).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`;
      } else if (it.kind === 'slst') {
        shape = `<ellipse cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" rx="4.5" ry="3.2" fill="${col}"/>`;
      } else {
        shape = `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="14" font-weight="bold" text-anchor="middle" dominant-baseline="central" fill="${col}">${it.node.def.symbol}</text>`;
      }

      elems.push(`${wrapOpen}${shape}${wrapClose}`);
    }

    for (const ar of layout.rowArrows) {
      const anchor = ar.dir === 1 ? 'end' : 'start';
      const txt = ar.dir === 1 ? '→' : '←';
      elems.push(
        `<text x="${(ar.x + ox).toFixed(1)}" y="${(ar.y + oy).toFixed(1)}" font-size="16" font-weight="bold" text-anchor="${anchor}" dominant-baseline="central" fill="#B83932">${txt}</text>`
      );
    }

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
      `<rect width="100%" height="100%" fill="#FFFDF9"/>`,
      ...elems,
      `</svg>`,
    ].join('\n');
  }

  function drawPaperGrid(ctx, width, height) {
    ctx.save();
    ctx.strokeStyle = 'rgba(180, 155, 125, 0.12)';
    ctx.lineWidth = 1;
    const step = 28;
    for (let x = step; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = step; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawEmptyHint(ctx, width, height) {
    ctx.save();
    ctx.fillStyle = '#A68D74';
    ctx.font = '16px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('點擊左下角的「鎖針」或「環起」，開始像玩遊戲一樣織出你的作品！', width / 2, height / 2);
    ctx.restore();
  }

  global.CrochetStudio = global.CrochetStudio || {};
  global.CrochetStudio.render3D = render3D;
  global.CrochetStudio.render2DChart = render2DChart;
  global.CrochetStudio.exportChartToSvg = exportChartToSvg;
})(window);
