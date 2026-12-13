/**
 * 編織拓樸編譯器與 3D PBD 彈性物理模擬引擎
 * 將 Pattern AST 編譯為針目節點與約束彈簧，並即時計算 3D 位置與張力。
 */
(function (global) {
  const { STITCHES } = global.CrochetStudio;

  let uidCounter = 1;
  function nextId(prefix = 'id') {
    uidCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${uidCounter}`;
  }

  function cloneProject(project) {
    return JSON.parse(JSON.stringify(project));
  }

  function normalizeProject(raw) {
    const p = cloneProject(raw);
    p.id = p.id || nextId('proj');
    p.title = p.title || '我的鉤織作品';
    p.mode = p.mode || 'flat';
    p.yarnColor = p.yarnColor || 'sky';
    p.rows = (p.rows || []).map((r, idx) => ({
      id: r.id || nextId('row'),
      index: idx,
      rowType: r.rowType || (idx === 0 ? 'foundation' : p.mode === 'round' ? 'round' : 'flat'),
      endAction: r.endAction || 'none',
      tokens: (r.tokens || []).map((t) => ({
        id: t.id || nextId('tok'),
        stitch: t.stitch || 'sc',
        count: Math.max(1, parseInt(t.count, 10) || 1),
        loopTarget: t.loopTarget || 'both',
        colorId: t.colorId || p.yarnColor || 'sky',
      })),
    }));
    if (p.rows.length === 0) {
      p.rows.push({
        id: nextId('row'),
        index: 0,
        rowType: 'foundation',
        endAction: 'none',
        tokens: [],
      });
    }
    return p;
  }

  /**
   * 編譯 AST 成為可物理模擬的 CrochetGraph
   * @param {Object} project
   * @param {Map<string, {x:number,y:number,z:number}>} prevPositions 用於增量穩定位置
   */
  function compileAndSimulate(project, prevPositions = new Map()) {
    const nodes = [];
    const nodeMap = new Map();
    const constraints = [];
    const rowSummaries = [];
    const warnings = [];

    const STITCH_W = 26;
    const STITCH_H = 26;

    let prevTopLoops = []; // 上一行可供掛載的頂部針目節點陣列（按織造順序）
    let prevRowType = null;
    let prevEndAction = 'none';
    let lastNode = null;
    let totalStitches = 0;

    // 追蹤每行初始走向方向（+1 向右，-1 向左）
    let flatDirection = 1;

    for (let rIdx = 0; rIdx < project.rows.length; rIdx++) {
      const row = project.rows[rIdx];
      const rowNodes = [];
      const rowTopLoops = [];

      // 決定本行如何消耗上一行的針目
      let availableLoops = [...prevTopLoops];
      if (row.rowType === 'flat' && prevEndAction === 'turn') {
        // 片鉤翻面：倒序走上一行的頂部針目
        availableLoops.reverse();
        flatDirection = -flatDirection;
      } else if (row.rowType === 'round' || row.rowType === 'magic_ring') {
        flatDirection = 1;
      }

      // 計算本行所有展開的單針動作（若為加針如 V/FV/TV，展開為同底針上的 2 個 V 字分岔針目）
      const expandedUnits = [];
      for (let tIdx = 0; tIdx < row.tokens.length; tIdx++) {
        const tok = row.tokens[tIdx];
        const def = STITCHES[tok.stitch] || STITCHES.sc;
        const isIncrease = def.producesTop === 2 && def.consumesBase === 1;
        for (let u = 0; u < tok.count; u++) {
          if (isIncrease) {
            expandedUnits.push({
              tokenId: tok.id,
              tokenIndex: tIdx,
              unitIndex: u,
              subIndex: 0,
              sharePrevParent: false,
              effectiveConsumes: 1,
              effectiveProduces: 1,
              effectiveWidth: 1.0,
              stitch: tok.stitch,
              def,
              loopTarget: tok.loopTarget || 'both',
              colorId: tok.colorId || project.yarnColor || 'sky',
            });
            expandedUnits.push({
              tokenId: tok.id,
              tokenIndex: tIdx,
              unitIndex: u,
              subIndex: 1,
              sharePrevParent: true,
              effectiveConsumes: 0,
              effectiveProduces: 1,
              effectiveWidth: 1.0,
              stitch: tok.stitch,
              def,
              loopTarget: tok.loopTarget || 'both',
              colorId: tok.colorId || project.yarnColor || 'sky',
            });
          } else {
            expandedUnits.push({
              tokenId: tok.id,
              tokenIndex: tIdx,
              unitIndex: u,
              subIndex: 0,
              sharePrevParent: false,
              effectiveConsumes: def.consumesBase,
              effectiveProduces: def.producesTop,
              effectiveWidth: def.width,
              stitch: tok.stitch,
              def,
              loopTarget: tok.loopTarget || 'both',
              colorId: tok.colorId || project.yarnColor || 'sky',
            });
          }
        }
      }

      // 若第 1 行接在 foundation 鎖針後面且開頭是空針、總消耗剛好少 1 針（如草圖 10 鎖針 -> 1 空針, 9 短針）
      const consumedInRow = expandedUnits.reduce((sum, u) => sum + u.effectiveConsumes, 0);
      let loopCursor = 0;
      let foundationOffsetAligned = false;
      if (
        rIdx === 1 &&
        prevRowType === 'foundation' &&
        availableLoops.length > 0 &&
        expandedUnits.length > 0 &&
        expandedUnits[0].def.isTurningChain &&
        consumedInRow === availableLoops.length - 1
      ) {
        // 第一個基礎鎖針留給轉彎立針位置，其餘 9 針精準對齊
        foundationOffsetAligned = true;
      }

      // 魔術環起針：建立虛擬中心錨點
      let ringCenterNode = null;
      if (row.rowType === 'magic_ring' && expandedUnits.length > 0) {
        ringCenterNode = {
          id: `ring_center_${rIdx}`,
          isAnchor: true,
          rowIndex: rIdx,
          x: 0,
          y: 0,
          z: 0,
          ox: 0,
          oy: 0,
          oz: 0,
          pinned: true,
        };
        nodes.push(ringCenterNode);
        nodeMap.set(ringCenterNode.id, ringCenterNode);
      }

      const isRound = row.rowType === 'magic_ring' || row.rowType === 'round';
      const estimatedCount = Math.max(expandedUnits.length, availableLoops.length, 1);

      // 計算本行主針法高度與起立空針數，讓立針總高度精準等於主針法高度（避免邊緣拉扯扭曲）
      const leadingTurnCount = expandedUnits.findIndex((u) => !u.def.isTurningChain);
      const turnTotal = leadingTurnCount === -1 ? expandedUnits.length : leadingTurnCount;
      const firstMainUnit = expandedUnits.find((u) => !u.def.isTurningChain);
      const targetRowHeight = firstMainUnit ? firstMainUnit.def.height : 1.0;
      const turnUnitHeight = turnTotal > 0 ? targetRowHeight / turnTotal : 0.8;
      const rowHasShaping = expandedUnits.some(
        (u) => u.def.producesTop === 2 || u.def.consumesBase >= 2
      );

      for (let i = 0; i < expandedUnits.length; i++) {
        const unit = expandedUnits[i];
        const def = unit.def;
        const nodeId = `n_${rIdx}_${i}`;

        // 找出這針掛載的底針父節點
        const parentIds = [];
        if (row.rowType === 'magic_ring') {
          if (ringCenterNode) parentIds.push(ringCenterNode.id);
        } else if (unit.sharePrevParent && rowNodes.length > 0) {
          const prevBrother = rowNodes[rowNodes.length - 1];
          parentIds.push(...prevBrother.parentIds);
        } else if (unit.effectiveConsumes > 0 && availableLoops.length > 0) {
          if (foundationOffsetAligned && loopCursor === 0) {
            loopCursor = 1; // 跳過最邊緣當立針基底的那一鎖
          }
          for (let c = 0; c < unit.effectiveConsumes; c++) {
            if (loopCursor < availableLoops.length) {
              parentIds.push(availableLoops[loopCursor].id);
              loopCursor++;
            } else {
              // 超出底針數：仍掛在最後一針上並發出新手提醒
              const fallback = availableLoops[availableLoops.length - 1];
              if (fallback) parentIds.push(fallback.id);
            }
          }
        } else if (def.isTurningChain && availableLoops.length > 0) {
          // 若連續多個立針，從底針開始逐節往上堆疊（避免全部擠在底部）
          const prevTurn = rowNodes.length > 0 && rowNodes[rowNodes.length - 1].def.isTurningChain
            ? rowNodes[rowNodes.length - 1]
            : null;
          if (prevTurn) {
            parentIds.push(prevTurn.id);
          } else {
            const anchor = availableLoops[Math.min(loopCursor, availableLoops.length - 1)];
            if (anchor) parentIds.push(anchor.id);
          }
        }

        // 計算合理初始座標（優先延續上一幀座標以獲得平滑動畫）
        let initX = 0;
        let initY = 0;
        let initZ = 0;
        const cached = prevPositions.get(nodeId);
        if (cached && cached.stitch === unit.stitch && cached.isRound === isRound) {
          initX = cached.x;
          initY = cached.y;
          initZ = cached.z;
        } else if (row.rowType === 'magic_ring') {
          const angle = (i / estimatedCount) * Math.PI * 2;
          const rad = STITCH_H * (0.95 + estimatedCount * 0.06);
          initX = Math.cos(angle) * rad;
          initY = Math.sin(angle) * rad;
          initZ = 0;
        } else if (row.rowType === 'foundation') {
          initX = i * STITCH_W;
          initY = 0;
          initZ = 0;
        } else if (isRound && parentIds.length > 0) {
          const p = nodeMap.get(parentIds[0]);
          const dist = Math.hypot(p.x, p.y) || STITCH_H;
          const baseAngle = Math.atan2(p.y, p.x);
          // 若同底針分岔出 2 針（加針 V 字展開），左右稍微張開角度
          const fanOffset = unit.sharePrevParent ? 0.18 : def.producesTop === 2 ? -0.18 : 0;
          const angle = baseAngle + fanOffset;
          const nextRad = dist + def.height * STITCH_H * 1.05;
          initX = Math.cos(angle) * nextRad;
          initY = Math.sin(angle) * nextRad;
          initZ = p.z + 1.5;
        } else if (parentIds.length > 0) {
          const p = nodeMap.get(parentIds[0]);
          const turnOffsetX = def.isTurningChain && !p.def?.isTurningChain ? -flatDirection * STITCH_W * 0.55 : 0;
          const stepH = def.isTurningChain ? turnUnitHeight : def.height;
          initX = p.x + turnOffsetX + (unit.sharePrevParent ? flatDirection * STITCH_W * 0.45 : 0);
          initY = p.y - stepH * STITCH_H; // 向上生長（Canvas Y 負方向為上）
          initZ = p.z + (isRound ? (rIdx % 2 === 0 ? 1.5 : -1.5) : 0);
        } else if (lastNode) {
          initX = lastNode.x + flatDirection * STITCH_W;
          initY = lastNode.y;
          initZ = lastNode.z;
        }

        const node = {
          id: nodeId,
          orderIndex: nodes.length,
          rowIndex: rIdx,
          tokenId: unit.tokenId,
          tokenIndex: unit.tokenIndex,
          unitIndex: unit.unitIndex,
          subIndex: unit.subIndex,
          sharePrevParent: unit.sharePrevParent,
          stitch: unit.stitch,
          def,
          effectiveHeight: def.isTurningChain ? turnUnitHeight : def.height,
          effectiveProduces: unit.effectiveProduces,
          effectiveWidth: unit.effectiveWidth,
          hasShaping: rowHasShaping,
          loopTarget: unit.loopTarget,
          colorId: unit.colorId,
          parentIds,
          prevInRowId: rowNodes.length > 0 ? rowNodes[rowNodes.length - 1].id : null,
          isRound,
          flatDirection,
          x: initX,
          y: initY,
          z: initZ,
          ox: initX,
          oy: initY,
          oz: initZ,
          pinned: row.rowType === 'foundation' && i === 0,
          strain: 0,
        };

        nodes.push(node);
        nodeMap.set(node.id, node);
        rowNodes.push(node);
        if (!def.isSkip) totalStitches += 1;

        // 產生頂部可鉤針目
        for (let p = 0; p < unit.effectiveProduces; p++) {
          rowTopLoops.push(node);
        }

        // 建立約束彈簧：
        // 1. 垂直掛載約束（本針 -> 父底針；首顆起立空針斜向偏移時使用實際幾何距離避免邊緣下墜）
        for (const pid of parentIds) {
          const pNode = nodeMap.get(pid);
          if (!pNode) continue;
          let restLen =
            row.rowType === 'magic_ring'
              ? STITCH_H * Math.max(0.85, expandedUnits.length / (Math.PI * 2)) * 0.95
              : (node.effectiveHeight || def.height) * STITCH_H;
          if (def.isTurningChain && !pNode.def?.isTurningChain && !isRound) {
            restLen = Math.hypot(STITCH_W * 0.55, (node.effectiveHeight || def.height) * STITCH_H);
          }
          constraints.push({
            a: node.id,
            b: pid,
            restLen,
            stiffness: 0.52,
            kind: 'post',
          });
        }

        // 2. 水平毛線相鄰約束（本針 -> 本行前一針；連續立針已透過垂直 post 串接則略過重複水平約束）
        if (rowNodes.length > 1) {
          const prevNode = rowNodes[rowNodes.length - 2];
          if (!(def.isTurningChain && prevNode.def.isTurningChain)) {
            let restW = ((unit.effectiveWidth + prevNode.effectiveWidth) * 0.5) * STITCH_W;
            if (def.isTurningChain || prevNode.def.isTurningChain) {
              restW = STITCH_W * 0.55;
            }
            constraints.push({
              a: prevNode.id,
              b: node.id,
              restLen: restW,
              stiffness: 0.52,
              kind: 'yarn',
            });
          }

          // 3. 剪切斜向穩定約束（僅對一般針目建立，避免立針把相鄰長針拉斜）
          if (!def.isTurningChain && !prevNode.def.isTurningChain && prevNode.parentIds.length > 0 && parentIds.length > 0) {
            const pA = prevNode.parentIds[0];
            const pB = parentIds[0];
            if (pA !== pB) {
              const diagLen = Math.hypot(STITCH_W, def.height * STITCH_H);
              constraints.push({
                a: node.id,
                b: pA,
                restLen: diagLen,
                stiffness: 0.28,
                kind: 'shear',
              });
              constraints.push({
                a: prevNode.id,
                b: pB,
                restLen: diagLen,
                stiffness: 0.28,
                kind: 'shear',
              });
            }
          }
        }

        // 4. 跨行垂直抗折彎約束（連接到祖父底針，防止織到第 3 排時織片像手風琴一樣對折內縮）
        if (!isRound && !def.isTurningChain && parentIds.length === 1) {
          const pNode = nodeMap.get(parentIds[0]);
          if (pNode && !pNode.def?.isTurningChain && pNode.parentIds && pNode.parentIds.length > 0) {
            const gpId = pNode.parentIds[0];
            const gpNode = nodeMap.get(gpId);
            if (gpNode && !gpNode.isAnchor) {
              constraints.push({
                a: node.id,
                b: gpId,
                restLen: (def.height + pNode.def.height) * STITCH_H,
                stiffness: 0.30,
                kind: 'bend',
              });
            }
          }
        }

        lastNode = node;
      }

      // 圈鉤首尾縫合約束
      if (isRound && rowNodes.length >= 3 && (row.endAction === 'join' || row.rowType === 'magic_ring')) {
        const first = rowNodes[0];
        const last = rowNodes[rowNodes.length - 1];
        constraints.push({
          a: last.id,
          b: first.id,
          restLen: STITCH_W,
          stiffness: 0.7,
          kind: 'yarn',
        });
      }

      // 片鉤每一行都加入水平跨一針抗皺約束，維持平織織片寬度不內縮
      if (!isRound) {
        const flatMain = rowNodes.filter((n) => !n.def.isTurningChain);
        for (let k = 0; k < flatMain.length - 2; k++) {
          const a = flatMain[k];
          const b = flatMain[k + 2];
          const mid = flatMain[k + 1];
          const spanW = (a.effectiveWidth * 0.5 + mid.effectiveWidth + b.effectiveWidth * 0.5) * STITCH_W;
          constraints.push({
            a: a.id,
            b: b.id,
            restLen: spanW,
            stiffness: 0.26,
            kind: 'bend',
          });
        }
      }

      // 本行針數統計與防呆診斷
      const requiredLoops = availableLoops.length;
      const usedLoops = foundationOffsetAligned ? loopCursor : loopCursor;
      const effectiveRequired = foundationOffsetAligned ? requiredLoops - 1 : requiredLoops;
      const remainingLoops = Math.max(0, effectiveRequired - usedLoops);
      const overflowLoops = Math.max(0, consumedInRow - effectiveRequired);

      if (rIdx > 0 && row.rowType !== 'magic_ring' && overflowLoops > 0 && requiredLoops > 0) {
        warnings.push({
          rowIndex: rIdx,
          type: 'overflow',
          message: `第 ${rIdx} 行多鉤了 ${overflowLoops} 個底針位置（上一行只有 ${requiredLoops} 個可鉤針目），可能會出現波浪擠壓喔！`,
        });
      } else if (
        rIdx > 0 &&
        row.endAction !== 'none' &&
        remainingLoops > 0 &&
        row.rowType !== 'magic_ring'
      ) {
        warnings.push({
          rowIndex: rIdx,
          type: 'short',
          message: `第 ${rIdx} 行還剩 ${remainingLoops} 個底針沒鉤完就換行了，織片邊緣可能會內縮。`,
        });
      }

      if (
        rIdx > 0 &&
        row.rowType === 'flat' &&
        expandedUnits.length > 0 &&
        !expandedUnits[0].def.isTurningChain &&
        expandedUnits[0].stitch !== 'ch' &&
        expandedUnits[0].stitch !== 'slst'
      ) {
        warnings.push({
          rowIndex: rIdx,
          type: 'missing_turn_ch',
          message: `第 ${rIdx} 行沒有先立「空針」直接鉤${expandedUnits[0].def.name}，邊角高度可能會略為拉緊。`,
        });
      }

      rowSummaries.push({
        rowIndex: rIdx,
        rowType: row.rowType,
        endAction: row.endAction,
        flatDirection,
        isRound,
        stitchCount: rowNodes.filter((n) => !n.def.isSkip).length,
        producedTopLoops: rowTopLoops.length,
        availableBaseLoops: effectiveRequired,
        usedBaseLoops: Math.min(usedLoops, effectiveRequired),
        remainingBaseLoops: remainingLoops,
        overflowLoops,
      });

      prevTopLoops = rowTopLoops;
      prevRowType = row.rowType;
      prevEndAction = row.endAction;
    }

    // 計算「鉤針游標」位置：下一針會鉤入哪個底針
    let nextTargetNode = null;
    const activeRowIdx = project.rows.length - 1;
    const activeRow = project.rows[activeRowIdx];
    const activeSummary = rowSummaries[activeRowIdx];
    if (activeRowIdx > 0 && activeRow && activeRow.rowType !== 'magic_ring') {
      const prevSummaryNodes = nodes.filter((n) => n.rowIndex === activeRowIdx - 1);
      // 從上一行的 topLoops 推算下一個未被使用的槽位
      const prevRowObj = project.rows[activeRowIdx - 1];
      let prevLoops = [];
      for (const n of prevSummaryNodes) {
        const prod = n.effectiveProduces !== undefined ? n.effectiveProduces : n.def.producesTop;
        for (let p = 0; p < prod; p++) prevLoops.push(n);
      }
      if (activeRow.rowType === 'flat' && prevRowObj.endAction === 'turn') {
        prevLoops.reverse();
      }
      const usedCount = activeSummary ? activeSummary.usedBaseLoops : 0;
      if (usedCount < prevLoops.length) {
        nextTargetNode = prevLoops[usedCount];
      }
    }

    // 執行 PBD (Position-Based Dynamics) 3D 彈性求解
    relaxPhysics(nodes, nodeMap, constraints);

    // 置中模型以便於 3D 視窗展示
    centerNodes(nodes);

    // 計算每針張力（Strain）與作品預估尺寸
    computeStrainAndMetrics(nodes, nodeMap, constraints);

    const bounds = getBounds(nodes);
    // 以 4mm 鉤針 + 中粗牛奶棉估算（約 1 短針 = 0.55 cm）
    const scaleCm = 0.55 / STITCH_W;
    const widthCm = +(bounds.width * scaleCm).toFixed(1);
    const heightCm = +(bounds.height * scaleCm).toFixed(1);
    const yarnMeters = +(totalStitches * 0.042).toFixed(1);

    return {
      nodes,
      nodeMap,
      constraints,
      rowSummaries,
      warnings,
      nextTargetNode,
      totalStitches,
      widthCm,
      heightCm,
      yarnMeters,
      bounds,
    };
  }

  function relaxPhysics(nodes, nodeMap, constraints) {
    if (nodes.length === 0) return;

    const iterations = nodes.length > 250 ? 45 : 75;

    for (let iter = 0; iter < iterations; iter++) {
      // 1. 滿足距離彈簧約束
      for (let i = 0; i < constraints.length; i++) {
        const c = constraints[i];
        const a = nodeMap.get(c.a);
        const b = nodeMap.get(c.b);
        if (!a || !b) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dy, dz) || 0.0001;
        const diff = (dist - c.restLen) / dist;
        const k = c.stiffness;

        const wA = a.pinned ? 0 : 1;
        const wB = b.pinned ? 0 : 1;
        const wSum = wA + wB;
        if (wSum === 0) continue;

        const corrX = dx * diff * k;
        const corrY = dy * diff * k;
        const corrZ = dz * diff * k;

        if (!a.pinned) {
          a.x += corrX * (wA / wSum);
          a.y += corrY * (wA / wSum);
          a.z += corrZ * (wA / wSum);
        }
        if (!b.pinned) {
          b.x -= corrX * (wB / wSum);
          b.y -= corrY * (wB / wSum);
          b.z -= corrZ * (wB / wSum);
        }
      }

      // 2. 溫和排斥力（僅在針目過於擁擠重疊時作用，圈鉤過擠時自然產生立體波浪 Z 起伏）
      const minSep = 12;
      const minSepSq = minSep * minSep;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (a.isAnchor) continue;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          if (b.isAnchor) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dz = b.z - a.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq > 0.001 && dSq < minSepSq) {
            const d = Math.sqrt(dSq);
            const push = ((minSep - d) / d) * 0.18;
            const zKick = (a.isRound || b.isRound) && Math.abs(dz) < 1.5 ? ((i % 2 === 0 ? 1 : -1) * 0.45) : 0;
            if (!a.pinned) {
              a.x -= dx * push;
              a.y -= dy * push;
              a.z -= dz * push + zKick;
            }
            if (!b.pinned) {
              b.x += dx * push;
              b.y += dy * push;
              b.z += dz * push - zKick;
            }
          }
        }
      }

      // 3. 輕微平鋪引導（在世界座標系中維持片鉤底排水平；無加減針的平織織片保持穩定平面）
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.rowIndex === 0 && !n.isRound && !n.pinned) {
          n.y *= 0.85;
          n.z *= 0.85;
        } else if (!n.isRound && !n.hasShaping && !n.pinned) {
          n.z *= 0.82;
        }
      }
    }
  }

  function centerNodes(nodes) {
    const stitchNodes = nodes.filter((n) => !n.isAnchor);
    if (stitchNodes.length === 0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const n of stitchNodes) {
      cx += n.x;
      cy += n.y;
      cz += n.z;
    }
    cx /= stitchNodes.length;
    cy /= stitchNodes.length;
    cz /= stitchNodes.length;
    for (const n of nodes) {
      // 保留世界座標給下一幀增量模擬，避免置中偏移破壞底排基準
      n.wx = n.x;
      n.wy = n.y;
      n.wz = n.z;
      n.x -= cx;
      n.y -= cy;
      n.z -= cz;
    }
  }

  function computeStrainAndMetrics(nodes, nodeMap, constraints) {
    const counts = new Map();
    const sums = new Map();
    for (const c of constraints) {
      if (c.kind === 'shear' || c.kind === 'bend') continue;
      const a = nodeMap.get(c.a);
      const b = nodeMap.get(c.b);
      if (!a || !b) continue;
      const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const ratio = (d - c.restLen) / Math.max(c.restLen, 1);
      for (const id of [c.a, c.b]) {
        sums.set(id, (sums.get(id) || 0) + ratio);
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    for (const n of nodes) {
      const cnt = counts.get(n.id) || 1;
      n.strain = (sums.get(n.id) || 0) / cnt;
    }
  }

  function getBounds(nodes) {
    if (nodes.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      if (n.isAnchor) continue;
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    if (minX === Infinity) return { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 };
    return {
      minX,
      maxX,
      minY,
      maxY,
      width: Math.max(20, maxX - minX + 26),
      height: Math.max(20, maxY - minY + 26),
    };
  }

  global.CrochetStudio = global.CrochetStudio || {};
  global.CrochetStudio.nextId = nextId;
  global.CrochetStudio.cloneProject = cloneProject;
  global.CrochetStudio.normalizeProject = normalizeProject;
  global.CrochetStudio.compileAndSimulate = compileAndSimulate;
})(window);
