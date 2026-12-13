/**
 * 鉤織樂園 CrochetBlocks 主應用程式控制器
 */
(function (global) {
  const {
    STITCHES,
    STITCH_ORDER,
    YARN_COLORS,
    LOOP_TARGETS,
    QUESTS,
    nextId,
    cloneProject,
    normalizeProject,
    compileAndSimulate,
    exportPattern,
    parseTextToRows,
    exportChartToSvg,
    render3D,
    render2DChart,
    SoundFX,
  } = global.CrochetStudio;

  // ====== 全域狀態 ======
  const state = {
    project: normalizeProject(QUESTS[0].project),
    activeQuestId: QUESTS[0].id,
    activeRowIndex: 2,
    activeColorId: 'sky',
    activeTab: 'blocks', // 'blocks' | 'text' | 'convert'
    convertFormat: 'zh_prose',
    viewMode: '3d', // '3d' | '2d'
    tensionMode: false,
    showLabels: false,
    autoTurnCh: true,
    selectedTokenId: null,
    hoveredTokenId: null,
    selectedNodeId: null,
    graph: null,
    prevPositions: new Map(),
    hitTargets: [],
    undoStack: [],
    redoStack: [],
    replayLimit: Infinity,
    replayTimer: null,
    cam: {
      yaw: 0.18,
      pitch: 0.25,
      zoom: 1.15,
      panX: 0,
      panY: 0,
    },
  };

  // ====== DOM 參照 ======
  const els = {
    tabs: document.querySelectorAll('.mode-tab'),
    tabBlocks: document.getElementById('tabBlocks'),
    tabText: document.getElementById('tabText'),
    tabConvert: document.getElementById('tabConvert'),
    questSelect: document.getElementById('questSelect'),
    questBanner: document.getElementById('questBanner'),
    btnNewBlank: document.getElementById('btnNewBlank'),
    btnSoundToggle: document.getElementById('btnSoundToggle'),
    loopBudgetBadge: document.getElementById('loopBudgetBadge'),
    chkAutoTurnCh: document.getElementById('chkAutoTurnCh'),
    patternRows: document.getElementById('patternRows'),
    stitchGrid: document.getElementById('stitchGrid'),
    yarnSwatches: document.getElementById('yarnSwatches'),
    btnMagicRing: document.getElementById('btnMagicRing'),
    btnNewRow: document.getElementById('btnNewRow'),
    btnJoinSeam: document.getElementById('btnJoinSeam'),
    notationTextarea: document.getElementById('notationTextarea'),
    btnApplyText: document.getElementById('btnApplyText'),
    textParseStatus: document.getElementById('textParseStatus'),
    quickSymbolBar: document.getElementById('quickSymbolBar'),
    convertFormatTabs: document.getElementById('convertFormatTabs'),
    convertedOutput: document.getElementById('convertedOutput'),
    btnCopyConverted: document.getElementById('btnCopyConverted'),
    btnDownloadSvg: document.getElementById('btnDownloadSvg'),
    btnDownloadJson: document.getElementById('btnDownloadJson'),
    simCanvas: document.getElementById('simCanvas'),
    workspace: document.getElementById('workspace'),
    paneResizer: document.getElementById('paneResizer'),
    btnView3D: document.getElementById('btnView3D'),
    btnView2D: document.getElementById('btnView2D'),
    btnTension: document.getElementById('btnTension'),
    btnLabels: document.getElementById('btnLabels'),
    btnReplay: document.getElementById('btnReplay'),
    btnResetCam: document.getElementById('btnResetCam'),
    btnToggleMaxSim: document.getElementById('btnToggleMaxSim'),
    statTotal: document.getElementById('statTotal'),
    statRows: document.getElementById('statRows'),
    statSize: document.getElementById('statSize'),
    statYarn: document.getElementById('statYarn'),
    tensionLegend: document.getElementById('tensionLegend'),
    warningToast: document.getElementById('warningToast'),
    btnUndo: document.getElementById('btnUndo'),
    btnRedo: document.getElementById('btnRedo'),
    stitchTooltip: document.getElementById('stitchTooltip'),
    tokenPopover: document.getElementById('tokenPopover'),
    actionModal: document.getElementById('actionModal'),
  };

  // ====== 歷史紀錄 (Undo / Redo) ======
  function pushUndo() {
    state.undoStack.push({
      project: cloneProject(state.project),
      activeRowIndex: state.activeRowIndex,
    });
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack = [];
    updateUndoRedoButtons();
  }

  function undo() {
    if (state.undoStack.length === 0) return;
    state.redoStack.push({
      project: cloneProject(state.project),
      activeRowIndex: state.activeRowIndex,
    });
    const prev = state.undoStack.pop();
    state.project = prev.project;
    state.activeRowIndex = Math.min(prev.activeRowIndex, state.project.rows.length - 1);
    SoundFX.undo();
    recomputeAndRenderAll(true);
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    state.undoStack.push({
      project: cloneProject(state.project),
      activeRowIndex: state.activeRowIndex,
    });
    const next = state.redoStack.pop();
    state.project = next.project;
    state.activeRowIndex = Math.min(next.activeRowIndex, state.project.rows.length - 1);
    SoundFX.stitch(1);
    recomputeAndRenderAll(true);
  }

  function updateUndoRedoButtons() {
    els.btnUndo.disabled = state.undoStack.length === 0;
    els.btnRedo.disabled = state.redoStack.length === 0;
  }

  // ====== 核心編譯與畫面同步 ======
  function recomputeAndRenderAll(resetPhysics = false) {
    // 快取上一幀世界座標，讓物理模擬增量平滑過渡；切換範本/復原時則重置物理位置避免殘留座標污染
    if (resetPhysics) {
      state.prevPositions = new Map();
    } else if (state.graph && state.graph.nodes) {
      const nextPos = new Map();
      for (const n of state.graph.nodes) {
        nextPos.set(n.id, {
          x: n.wx !== undefined ? n.wx : n.x,
          y: n.wy !== undefined ? n.wy : n.y,
          z: n.wz !== undefined ? n.wz : n.z,
          stitch: n.stitch,
          isRound: n.isRound,
        });
      }
      state.prevPositions = nextPos;
    }

    state.graph = compileAndSimulate(state.project, state.prevPositions);
    renderEditorRows();
    renderBudgetAndWarnings();
    renderStatsAndQuest();
    syncTextAndConvertViews();
    updateUndoRedoButtons();
  }

  // ====== 左上：渲染積木行數編輯器 ======
  function renderEditorRows() {
    const container = els.patternRows;
    container.innerHTML = '';

    state.project.rows.forEach((row, rIdx) => {
      const rowEl = document.createElement('div');
      rowEl.className = `pattern-row ${rIdx === state.activeRowIndex ? 'active-row' : ''}`;
      rowEl.addEventListener('click', () => {
        state.activeRowIndex = rIdx;
        renderEditorRows();
        renderBudgetAndWarnings();
      });

      const numEl = document.createElement('div');
      numEl.className = 'row-num';
      numEl.textContent = row.index;
      rowEl.appendChild(numEl);

      const contentEl = document.createElement('div');
      contentEl.className = 'row-content';

      if (row.rowType === 'magic_ring') {
        const mrBadge = document.createElement('span');
        mrBadge.className = 'row-prefix-badge';
        mrBadge.textContent = '環起';
        contentEl.appendChild(mrBadge);
      }

      if (row.tokens.length === 0) {
        const placeholder = document.createElement('span');
        placeholder.style.color = '#b29b84';
        placeholder.style.fontSize = '13.5px';
        placeholder.textContent =
          rIdx === state.activeRowIndex ? '← 點擊下方針法按鈕加入這一行' : '（空行）';
        contentEl.appendChild(placeholder);
      }

      row.tokens.forEach((tok, tIdx) => {
        const def = STITCHES[tok.stitch] || STITCHES.sc;
        const colorInfo = YARN_COLORS.find((c) => c.id === tok.colorId) || YARN_COLORS[2];

        const wrap = document.createElement('span');
        wrap.className = 'token-chip-wrap';

        const countBtn = document.createElement('button');
        countBtn.type = 'button';
        countBtn.className = 'token-count-btn';
        countBtn.textContent = tok.count;
        countBtn.title = '點擊修改針數';
        countBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openTokenPopover(e.currentTarget, rIdx, tIdx);
        });

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `token-stitch-pill ${state.selectedTokenId === tok.id ? 'selected' : ''}`;
        pill.dataset.tokenId = tok.id;

        const dot = document.createElement('span');
        dot.className = 'token-color-dot';
        dot.style.background = colorInfo.hex;
        pill.appendChild(dot);

        const label = document.createElement('span');
        label.textContent = def.name;
        pill.appendChild(label);

        if (tok.loopTarget && tok.loopTarget !== 'both') {
          const lt = document.createElement('span');
          lt.className = 'token-loop-tag';
          lt.textContent = LOOP_TARGETS[tok.loopTarget].short;
          pill.appendChild(lt);
        }

        pill.addEventListener('mouseenter', () => {
          state.hoveredTokenId = tok.id;
        });
        pill.addEventListener('mouseleave', () => {
          if (state.hoveredTokenId === tok.id) state.hoveredTokenId = null;
        });
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          state.selectedTokenId = tok.id;
          openTokenPopover(e.currentTarget, rIdx, tIdx);
        });

        wrap.appendChild(countBtn);
        wrap.appendChild(pill);

        if (tIdx < row.tokens.length - 1 || row.endAction !== 'none') {
          const comma = document.createElement('span');
          comma.className = 'comma-sep';
          comma.textContent = ',';
          wrap.appendChild(comma);
        }

        contentEl.appendChild(wrap);
      });

      if (row.endAction !== 'none') {
        const endEl = document.createElement('span');
        endEl.className = 'end-action-tag';
        endEl.textContent =
          row.endAction === 'turn'
            ? 'turn'
            : row.endAction === 'join'
            ? 'join (引拔換圈)'
            : '縫合收尾';
        endEl.title = '點擊可切換行末動作';
        endEl.addEventListener('click', (e) => {
          e.stopPropagation();
          pushUndo();
          row.endAction = row.endAction === 'turn' ? 'join' : row.endAction === 'join' ? 'none' : 'turn';
          recomputeAndRenderAll();
        });
        contentEl.appendChild(endEl);
      }

      rowEl.appendChild(contentEl);

      // 右側針數徽章與刪除行鈕
      const metaEl = document.createElement('div');
      metaEl.className = 'row-meta';
      const summary = state.graph ? state.graph.rowSummaries[rIdx] : null;
      if (summary && summary.stitchCount > 0) {
        const cBadge = document.createElement('span');
        cBadge.className = 'row-count-pill';
        cBadge.textContent = `${summary.stitchCount}針`;
        metaEl.appendChild(cBadge);
      }

      if (state.project.rows.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'row-del-btn';
        delBtn.textContent = '✕';
        delBtn.title = '刪除此行';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          pushUndo();
          state.project.rows.splice(rIdx, 1);
          state.project.rows.forEach((r, idx) => (r.index = idx));
          state.activeRowIndex = Math.min(state.activeRowIndex, state.project.rows.length - 1);
          SoundFX.undo();
          recomputeAndRenderAll();
        });
        metaEl.appendChild(delBtn);
      }

      rowEl.appendChild(metaEl);
      container.appendChild(rowEl);
    });
  }

  // ====== 針法積木點擊彈窗 ======
  function openTokenPopover(anchorEl, rowIdx, tokIdx) {
    closePopovers();
    const row = state.project.rows[rowIdx];
    const tok = row.tokens[tokIdx];
    if (!tok) return;

    const pop = els.tokenPopover;
    const def = STITCHES[tok.stitch] || STITCHES.sc;

    pop.innerHTML = `
      <div class="popover-title">編輯積木：${def.name} (${def.symbol})</div>
      <div class="popover-row">
        <span>針數</span>
        <div class="stepper-box">
          <button type="button" id="popMinus">-</button>
          <input type="number" id="popCountInput" min="1" max="200" value="${tok.count}" />
          <button type="button" id="popPlus">+</button>
        </div>
      </div>
      <div class="popover-row" style="flex-direction:column; align-items:flex-start;">
        <span style="font-size:12px; color:#8c7056;">挑針位置</span>
        <div class="popover-choices" id="popLoopChoices">
          ${Object.values(LOOP_TARGETS)
            .map(
              (lt) =>
                `<button type="button" data-lt="${lt.id}" class="${
                  (tok.loopTarget || 'both') === lt.id ? 'active' : ''
                }">${lt.label}</button>`
            )
            .join('')}
        </div>
      </div>
      <div class="popover-row" style="flex-direction:column; align-items:flex-start;">
        <span style="font-size:12px; color:#8c7056;">此段換色</span>
        <div class="yarn-swatches" id="popColorSwatches" style="grid-template-columns: repeat(8, 1fr);">
          ${YARN_COLORS.map(
            (c) =>
              `<button type="button" class="swatch-dot ${
                tok.colorId === c.id ? 'active' : ''
              }" data-cid="${c.id}" style="background:${c.hex}" title="${c.name}"></button>`
          ).join('')}
        </div>
      </div>
      <button type="button" class="popover-danger" id="popDeleteTok">刪除此針法積木</button>
    `;

    const rect = anchorEl.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - 280, rect.left)}px`;
    pop.style.top = `${Math.min(window.innerHeight - 280, rect.bottom + 6)}px`;
    pop.classList.remove('hidden');

    const input = pop.querySelector('#popCountInput');
    const applyCount = (val) => {
      const n = Math.max(1, Math.min(200, parseInt(val, 10) || 1));
      if (n === tok.count) return;
      pushUndo();
      tok.count = n;
      delete tok._autoTurnCh;
      input.value = n;
      SoundFX.stitch(def.height);
      recomputeAndRenderAll();
    };

    pop.querySelector('#popMinus').addEventListener('click', () => applyCount(tok.count - 1));
    pop.querySelector('#popPlus').addEventListener('click', () => applyCount(tok.count + 1));
    input.addEventListener('change', (e) => applyCount(e.target.value));

    pop.querySelectorAll('#popLoopChoices button').forEach((btn) => {
      btn.addEventListener('click', () => {
        pushUndo();
        tok.loopTarget = btn.dataset.lt;
        pop.querySelectorAll('#popLoopChoices button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        recomputeAndRenderAll();
      });
    });

    pop.querySelectorAll('#popColorSwatches button').forEach((btn) => {
      btn.addEventListener('click', () => {
        pushUndo();
        tok.colorId = btn.dataset.cid;
        pop.querySelectorAll('#popColorSwatches button').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        recomputeAndRenderAll();
      });
    });

    pop.querySelector('#popDeleteTok').addEventListener('click', () => {
      pushUndo();
      row.tokens.splice(tokIdx, 1);
      closePopovers();
      SoundFX.undo();
      recomputeAndRenderAll();
    });
  }

  function closePopovers() {
    els.tokenPopover.classList.add('hidden');
    els.actionModal.classList.add('hidden');
  }

  // ====== 左下：渲染針法按鈕與毛線色盤 ======
  function renderPalette() {
    els.stitchGrid.innerHTML = '';
    STITCH_ORDER.forEach((id) => {
      const def = STITCHES[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stitch-btn';
      btn.innerHTML = `
        <span>${def.name}</span>
        <span class="stitch-btn-sub">${def.symbol} · ${def.us}</span>
      `;
      btn.addEventListener('click', () => addStitchToActiveRow(id));
      btn.addEventListener('mouseenter', (e) => showTooltip(e.currentTarget, def));
      btn.addEventListener('mouseleave', hideTooltip);
      els.stitchGrid.appendChild(btn);
    });

    els.yarnSwatches.innerHTML = '';
    YARN_COLORS.forEach((c) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `swatch-dot ${state.activeColorId === c.id ? 'active' : ''}`;
      dot.style.background = c.hex;
      dot.title = `切換目前毛線顏色：${c.name}`;
      dot.addEventListener('click', () => {
        state.activeColorId = c.id;
        renderPalette();
      });
      els.yarnSwatches.appendChild(dot);
    });
  }

  function showTooltip(el, def) {
    const tip = els.stitchTooltip;
    tip.innerHTML = `
      <strong>${def.name}</strong>（符號：${def.symbol} ｜ 美式：${def.us}）<br/>
      <span style="color:#ffd89b;">高度：${def.height}× ｜ 耗底針：${def.consumesBase} → 產出：${def.producesTop}</span><br/>
      ${def.desc}
    `;
    const rect = el.getBoundingClientRect();
    tip.style.left = `${Math.min(window.innerWidth - 255, rect.left)}px`;
    tip.style.top = `${Math.max(10, rect.top - 92)}px`;
    tip.classList.remove('hidden');
  }

  function hideTooltip() {
    els.stitchTooltip.classList.add('hidden');
  }

  // ====== 按鈕動作：加針、環起、換行、縫合 ======
  function addStitchToActiveRow(stitchId) {
    closePopovers();
    pushUndo();

    const row = state.project.rows[state.activeRowIndex];
    if (!row) return;

    // 若本行目前只有系統在換行時自動補的「空針」，根據使用者剛點下的第一針自動調整立針高度
    if (
      row.tokens.length === 1 &&
      row.tokens[0]._autoTurnCh &&
      stitchId !== 'turning_ch' &&
      stitchId !== 'ch'
    ) {
      const targetTurnCount =
        stitchId === 'tr' ? 4 :
        stitchId === 'dc' || stitchId === 'dc_inc' || stitchId === 'dc_dec' || stitchId === 'puff' || stitchId === 'popcorn' ? 3 :
        stitchId === 'hdc' || stitchId === 'hdc_inc' ? 2 :
        1;
      row.tokens[0].count = targetTurnCount;
      row.tokens[0].colorId = state.activeColorId;
      delete row.tokens[0]._autoTurnCh;
    }

    // 若這是第 0 行且目前為空，使用者按非鎖針時，貼心保持在基礎行或提示
    const lastTok = row.tokens[row.tokens.length - 1];
    if (
      lastTok &&
      lastTok.stitch === stitchId &&
      lastTok.loopTarget === 'both' &&
      lastTok.colorId === state.activeColorId
    ) {
      lastTok.count += 1;
      delete lastTok._autoTurnCh;
      state.selectedTokenId = lastTok.id;
    } else {
      const newTok = {
        id: nextId('tok'),
        stitch: stitchId,
        count: 1,
        loopTarget: 'both',
        colorId: state.activeColorId,
      };
      row.tokens.push(newTok);
      state.selectedTokenId = newTok.id;
    }

    const def = STITCHES[stitchId] || STITCHES.sc;
    SoundFX.stitch(def.height);
    recomputeAndRenderAll();
  }

  function openMagicRingModal(anchorEl) {
    closePopovers();
    const modal = els.actionModal;
    modal.innerHTML = `
      <div class="popover-title">選擇「環起（魔術環）」針數</div>
      <div class="popover-choices">
        <button type="button" data-mr="sc:6">6 短針環起（玩偶/圓球）</button>
        <button type="button" data-mr="sc:8">8 短針環起（平坦圓墊）</button>
        <button type="button" data-mr="hdc:10">10 中長針環起</button>
        <button type="button" data-mr="dc:12">12 長針環起（杯墊/花朵）</button>
      </div>
    `;
    const rect = anchorEl.getBoundingClientRect();
    modal.style.left = `${Math.max(10, rect.left - 140)}px`;
    modal.style.top = `${Math.max(10, rect.top - 120)}px`;
    modal.classList.remove('hidden');

    modal.querySelectorAll('button[data-mr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [stitch, cntStr] = btn.dataset.mr.split(':');
        const count = parseInt(cntStr, 10);
        pushUndo();
        state.project.mode = 'round';
        state.project.rows = [
          {
            id: nextId('row'),
            index: 0,
            rowType: 'magic_ring',
            endAction: 'join',
            tokens: [
              {
                id: nextId('tok'),
                stitch,
                count,
                loopTarget: 'both',
                colorId: state.activeColorId,
              },
            ],
          },
          {
            id: nextId('row'),
            index: 1,
            rowType: 'round',
            endAction: 'none',
            tokens: [],
          },
        ];
        state.activeRowIndex = 1;
        closePopovers();
        SoundFX.turn();
        recomputeAndRenderAll(true);
      });
    });
  }

  function handleNewRow() {
    closePopovers();
    const curRow = state.project.rows[state.activeRowIndex];
    if (!curRow) return;

    // 防呆：空白行或只有起立空針還沒鉤主針時，不重複換行
    if (curRow.tokens.length === 0) {
      showToastMsg('💡 請先在這一行加入針法（例如鎖針或短針），再按「換行」喔！');
      return;
    }
    const hasMainStitch = curRow.tokens.some((t) => !STITCHES[t.stitch]?.isTurningChain);
    if (!hasMainStitch) {
      showToastMsg('💡 這一行目前只有起立空針，請先鉤入短針或長針再「換行」喔！');
      return;
    }

    pushUndo();
    const isRoundProject = state.project.mode === 'round' || curRow.rowType === 'magic_ring' || curRow.rowType === 'round';
    if (curRow.endAction === 'none') {
      curRow.endAction = isRoundProject ? 'join' : 'turn';
    }

    const newRowIdx = state.activeRowIndex + 1;
    const newTokens = [];
    if (!isRoundProject && state.autoTurnCh) {
      const lastMain = [...curRow.tokens].reverse().find((t) => !STITCHES[t.stitch]?.isTurningChain);
      const turnChCount =
        lastMain?.stitch === 'tr' ? 4 :
        lastMain?.stitch === 'dc' || lastMain?.stitch === 'dc_inc' || lastMain?.stitch === 'dc_dec' ? 3 :
        lastMain?.stitch === 'hdc' || lastMain?.stitch === 'hdc_inc' ? 2 : 1;
      newTokens.push({
        id: nextId('tok'),
        stitch: 'turning_ch',
        count: turnChCount,
        loopTarget: 'both',
        colorId: state.activeColorId,
        _autoTurnCh: true,
      });
    }

    // 若下一行原本就是空的預備行，直接沿用並填入立針，避免產生多餘空行
    const existingNext = state.project.rows[newRowIdx];
    if (existingNext && existingNext.tokens.length === 0) {
      existingNext.rowType = isRoundProject ? 'round' : 'flat';
      existingNext.endAction = 'none';
      existingNext.tokens = newTokens;
    } else {
      const newRow = {
        id: nextId('row'),
        index: newRowIdx,
        rowType: isRoundProject ? 'round' : 'flat',
        endAction: 'none',
        tokens: newTokens,
      };
      state.project.rows.splice(newRowIdx, 0, newRow);
    }

    state.project.rows.forEach((r, idx) => (r.index = idx));
    state.activeRowIndex = newRowIdx;

    SoundFX.turn();
    recomputeAndRenderAll();

    // 自動捲動讓新行保持在可視範圍
    const activeRowEl = els.patternRows.querySelector('.pattern-row.active-row');
    if (activeRowEl) {
      activeRowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function openJoinSeamModal(anchorEl) {
    closePopovers();
    const modal = els.actionModal;
    modal.innerHTML = `
      <div class="popover-title">縫合與收尾動作</div>
      <div class="popover-choices">
        <button type="button" id="actJoinRing">頭尾引拔圍成圈（變成環狀）</button>
        <button type="button" id="actFastenOff">斷線收尾（完成作品！）</button>
      </div>
    `;
    const rect = anchorEl.getBoundingClientRect();
    modal.style.left = `${Math.max(10, rect.left - 140)}px`;
    modal.style.top = `${Math.max(10, rect.top - 90)}px`;
    modal.classList.remove('hidden');

    modal.querySelector('#actJoinRing').addEventListener('click', () => {
      pushUndo();
      const row = state.project.rows[state.activeRowIndex];
      row.rowType = 'round';
      row.endAction = 'join';
      state.project.mode = 'round';
      closePopovers();
      SoundFX.turn();
      recomputeAndRenderAll();
    });

    modal.querySelector('#actFastenOff').addEventListener('click', () => {
      pushUndo();
      const row = state.project.rows[state.activeRowIndex];
      row.endAction = 'fasten_off';
      closePopovers();
      SoundFX.celebrate();
      recomputeAndRenderAll();
      showToastMsg('🎉 恭喜完成作品！你可以在「轉換」分頁匯出 2D 圖解或分享給朋友！');
    });
  }

  // ====== 預算條與新手防呆提醒 ======
  function renderBudgetAndWarnings() {
    const g = state.graph;
    if (!g) return;
    const summary = g.rowSummaries[state.activeRowIndex];
    const row = state.project.rows[state.activeRowIndex];
    const badge = els.loopBudgetBadge;

    if (!row || !summary) {
      badge.className = 'budget-badge';
      badge.textContent = '準備起針';
    } else if (row.rowType === 'foundation') {
      badge.className = 'budget-badge ok';
      badge.textContent = `起針底鍊：目前 ${summary.stitchCount} 針（打好基底後點「換行」）`;
    } else if (row.rowType === 'magic_ring') {
      badge.className = 'budget-badge ok';
      badge.textContent = `魔術環起針：目前 ${summary.stitchCount} 針`;
    } else if (summary.availableBaseLoops === 0) {
      badge.className = 'budget-badge warn';
      badge.textContent = '上一行還沒有可鉤針目喔！';
    } else if (summary.remainingBaseLoops === 0 && summary.overflowLoops === 0) {
      badge.className = 'budget-badge ok';
      badge.textContent = `本行針目：${summary.usedBaseLoops} / ${summary.availableBaseLoops} ✓ 已對齊！可點「換行」`;
    } else if (summary.overflowLoops > 0) {
      badge.className = 'budget-badge warn';
      badge.textContent = `注意：已超出底針 ${summary.overflowLoops} 針（共 ${summary.availableBaseLoops} 針可鉤）`;
    } else {
      badge.className = 'budget-badge';
      badge.textContent = `本行進度：已鉤 ${summary.usedBaseLoops} / ${summary.availableBaseLoops}（還剩 ${summary.remainingBaseLoops} 針可鉤）`;
    }

    if (g.warnings.length > 0) {
      els.warningToast.textContent = `💡 小提醒：${g.warnings[0].message}`;
      els.warningToast.classList.remove('hidden');
    } else {
      els.warningToast.classList.add('hidden');
    }
  }

  function showToastMsg(msg) {
    els.warningToast.textContent = msg;
    els.warningToast.classList.remove('hidden');
  }

  // ====== 統計數據與關卡檢查 ======
  function renderStatsAndQuest() {
    const g = state.graph;
    if (!g) return;
    els.statTotal.textContent = g.totalStitches;
    els.statRows.textContent = state.project.rows.filter((r) => r.tokens.length > 0).length;
    els.statSize.textContent = `${g.widthCm} × ${g.heightCm} cm`;
    els.statYarn.textContent = `${g.yarnMeters} m`;

    const quest = QUESTS.find((q) => q.id === state.activeQuestId);
    if (!quest) {
      els.questBanner.classList.add('hidden');
      return;
    }
    els.questBanner.classList.remove('hidden');
    const passed =
      typeof quest.checkGoal === 'function' &&
      quest.checkGoal({
        rowCount: state.project.rows.filter((r) => r.tokens.length > 0).length,
        totalStitches: g.totalStitches,
        warnings: g.warnings,
      });

    if (passed) {
      els.questBanner.className = 'quest-banner completed';
      els.questBanner.textContent = `✨ ${quest.level} 過關！已達成「${quest.title}」目標！`;
    } else {
      els.questBanner.className = 'quest-banner';
      els.questBanner.textContent = `${quest.level} 任務：${quest.desc}`;
    }
  }

  // ====== 粉色 & 綠色分頁同步 ======
  function syncTextAndConvertViews() {
    if (document.activeElement !== els.notationTextarea) {
      els.notationTextarea.value = exportPattern(state.project, 'zh_block');
    }
    els.convertedOutput.textContent = exportPattern(state.project, state.convertFormat) || '（目前尚無針法內容）';
  }

  function applyTextEditorChanges() {
    const { rows, errors } = parseTextToRows(els.notationTextarea.value, state.activeColorId);
    if (errors.length > 0) {
      els.textParseStatus.className = 'parse-status error';
      els.textParseStatus.textContent = `⚠ ${errors[0]}`;
    } else {
      els.textParseStatus.className = 'parse-status';
      els.textParseStatus.textContent = '✓ 解析成功，已即時更新積木與模擬畫面！';
    }
    pushUndo();
    state.project.rows = rows;
    state.project.mode = rows[0]?.rowType === 'magic_ring' ? 'round' : 'flat';
    state.activeRowIndex = Math.max(0, rows.length - 1);
    recomputeAndRenderAll(true);
  }

  // ====== Canvas 主動畫迴圈與互動 ======
  function setupCanvas() {
    const canvas = els.simCanvas;
    const ctx = canvas.getContext('2d');

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => resize());
      ro.observe(canvas.parentElement);
    }

    let dragging = false;
    let movedDist = 0;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      movedDist = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.hypot(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;

      if (state.viewMode === '3d') {
        state.cam.yaw += dx * 0.008;
        state.cam.pitch = Math.max(-1.45, Math.min(1.45, state.cam.pitch + dy * 0.008));
      } else {
        state.cam.panX += dx;
        state.cam.panY += dy;
      }
    });

    canvas.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      canvas.releasePointerCapture(e.pointerId);

      // 若幾乎沒拖曳，視為點擊針目（雙向連動定位左側積木）
      if (movedDist < 5 && state.hitTargets.length > 0) {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        for (const h of state.hitTargets) {
          if (Math.hypot(mx - h.sx, my - h.sy) <= h.r + 4) {
            state.selectedNodeId = h.node.id;
            state.selectedTokenId = h.node.tokenId;
            state.activeRowIndex = h.node.rowIndex;
            renderEditorRows();
            renderBudgetAndWarnings();
            SoundFX.stitch(1.1);
            break;
          }
        }
      }
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.92 : 1.08;
        state.cam.zoom = Math.max(0.4, Math.min(2.8, state.cam.zoom * factor));
      },
      { passive: false }
    );

    function frame(nowMs) {
      const rect = canvas.parentElement.getBoundingClientRect();
      if (state.graph && rect.width > 0 && rect.height > 0) {
        const opts = {
          cam: state.cam,
          tensionMode: state.tensionMode,
          showLabels: state.showLabels,
          highlightTokenId: state.hoveredTokenId || state.selectedTokenId,
          selectedNodeId: state.selectedNodeId,
          replayLimit: state.replayLimit,
          questId: state.activeQuestId,
          nowMs,
        };
        if (state.viewMode === '3d') {
          state.hitTargets = render3D(ctx, rect.width, rect.height, state.graph, opts);
        } else {
          state.hitTargets = render2DChart(ctx, rect.width, rect.height, state.graph, opts);
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  // ====== 事件綁定 ======
  function bindEvents() {
    // 頂部三色分頁
    els.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        state.activeTab = target;
        els.tabs.forEach((t) => {
          t.classList.toggle('active', t === tab);
          t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
        });
        els.tabBlocks.classList.toggle('active', target === 'blocks');
        els.tabText.classList.toggle('active', target === 'text');
        els.tabConvert.classList.toggle('active', target === 'convert');
        syncTextAndConvertViews();
      });
    });

    // 關卡/範本切換
    els.questSelect.addEventListener('change', (e) => {
      const q = QUESTS.find((item) => item.id === e.target.value);
      if (!q) return;
      pushUndo();
      state.activeQuestId = q.id;
      state.project = normalizeProject(q.project);
      state.activeColorId = state.project.yarnColor || 'sky';
      state.activeRowIndex = Math.max(0, state.project.rows.length - 1);
      state.selectedTokenId = null;
      renderPalette();
      recomputeAndRenderAll(true);
    });

    // 空白新織片
    els.btnNewBlank.addEventListener('click', () => {
      pushUndo();
      state.activeQuestId = 'free';
      state.project = normalizeProject({
        title: '新作品',
        mode: 'flat',
        yarnColor: state.activeColorId,
        rows: [{ rowType: 'foundation', endAction: 'none', tokens: [] }],
      });
      state.activeRowIndex = 0;
      state.selectedTokenId = null;
      recomputeAndRenderAll(true);
    });

    // 音效開關
    els.btnSoundToggle.addEventListener('click', () => {
      const next = !SoundFX.isEnabled();
      SoundFX.setEnabled(next);
      els.btnSoundToggle.textContent = next ? '🔊 音效開' : '🔇 靜音';
    });

    els.chkAutoTurnCh.addEventListener('change', (e) => {
      state.autoTurnCh = e.target.checked;
    });

    // 結構控制按鈕
    els.btnMagicRing.addEventListener('click', (e) => openMagicRingModal(e.currentTarget));
    els.btnNewRow.addEventListener('click', handleNewRow);
    els.btnJoinSeam.addEventListener('click', (e) => openJoinSeamModal(e.currentTarget));

    // 粉色文字模式按鈕
    els.btnApplyText.addEventListener('click', applyTextEditorChanges);
    els.quickSymbolBar.querySelectorAll('button[data-insert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ta = els.notationTextarea;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        const val = btn.dataset.insert;
        ta.value = ta.value.slice(0, start) + val + ta.value.slice(end);
        ta.focus();
        ta.selectionStart = ta.selectionEnd = start + val.length;
      });
    });

    // 綠色轉換分頁
    els.convertFormatTabs.querySelectorAll('.fmt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.convertFormat = btn.dataset.fmt;
        els.convertFormatTabs.querySelectorAll('.fmt-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        syncTextAndConvertViews();
      });
    });

    els.btnCopyConverted.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(els.convertedOutput.textContent);
        els.btnCopyConverted.textContent = '✓ 已複製！';
        setTimeout(() => (els.btnCopyConverted.textContent = '📋 複製目前格式'), 1500);
      } catch {
        alert('請手動選取下方文字複製。');
      }
    });

    els.btnDownloadSvg.addEventListener('click', () => {
      if (!state.graph) return;
      const svg = exportChartToSvg(state.graph);
      downloadFile('crochet-chart.svg', svg, 'image/svg+xml');
    });

    els.btnDownloadJson.addEventListener('click', () => {
      downloadFile('crochet-project.json', JSON.stringify(state.project, null, 2), 'application/json');
    });

    // 模擬區 HUD 控制
    els.btnView3D.addEventListener('click', () => {
      state.viewMode = '3d';
      els.btnView3D.classList.add('active');
      els.btnView2D.classList.remove('active');
    });

    els.btnView2D.addEventListener('click', () => {
      state.viewMode = '2d';
      els.btnView2D.classList.add('active');
      els.btnView3D.classList.remove('active');
    });

    els.btnTension.addEventListener('click', () => {
      state.tensionMode = !state.tensionMode;
      els.btnTension.classList.toggle('active', state.tensionMode);
      els.tensionLegend.classList.toggle('hidden', !state.tensionMode);
    });

    els.btnLabels.addEventListener('click', () => {
      state.showLabels = !state.showLabels;
      els.btnLabels.classList.toggle('active', state.showLabels);
    });

    els.btnResetCam.addEventListener('click', () => {
      state.cam = { yaw: 0.18, pitch: 0.25, zoom: 1.15, panX: 0, panY: 0 };
    });

    // 放大 / 還原模擬視窗
    els.btnToggleMaxSim.addEventListener('click', () => {
      const isMax = els.workspace.classList.toggle('sim-maximized');
      els.btnToggleMaxSim.classList.toggle('active', isMax);
      els.btnToggleMaxSim.textContent = isMax ? '🗗 還原雙欄' : '⛶ 放大';
    });

    // 拖曳分隔線自行調整模擬視窗大小（桌面左右拖曳 / 手機上下拖曳）
    setupPaneResizer();

    els.btnReplay.addEventListener('click', () => {
      if (!state.graph || state.graph.nodes.length === 0) return;
      if (state.replayTimer) {
        clearInterval(state.replayTimer);
        state.replayTimer = null;
        state.replayLimit = Infinity;
        els.btnReplay.textContent = '▶ 重播';
        return;
      }
      state.replayLimit = 1;
      els.btnReplay.textContent = '⏹ 停止';
      state.replayTimer = setInterval(() => {
        state.replayLimit += 1;
        SoundFX.stitch(1);
        if (state.replayLimit > state.graph.nodes.length) {
          clearInterval(state.replayTimer);
          state.replayTimer = null;
          state.replayLimit = Infinity;
          els.btnReplay.textContent = '▶ 重播';
        }
      }, 220);
    });

    // 底部雙箭頭 Undo / Redo + 快捷鍵
    els.btnUndo.addEventListener('click', undo);
    els.btnRedo.addEventListener('click', redo);

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (document.activeElement === els.notationTextarea) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (document.activeElement === els.notationTextarea) return;
        e.preventDefault();
        redo();
      }
    });

    // 點擊空白處關閉彈窗
    document.addEventListener('click', (e) => {
      if (
        !els.tokenPopover.contains(e.target) &&
        !els.actionModal.contains(e.target) &&
        !e.target.closest('#btnMagicRing') &&
        !e.target.closest('#btnJoinSeam')
      ) {
        closePopovers();
      }
    });
  }

  function setupPaneResizer() {
    const resizer = els.paneResizer;
    const ws = els.workspace;
    if (!resizer || !ws) return;

    // 恢復使用者上次調整的視窗比例
    try {
      const savedLeft = localStorage.getItem('crochet_left_pane_pct');
      if (savedLeft) ws.style.setProperty('--left-pane-width', savedLeft);
      const savedSimH = localStorage.getItem('crochet_sim_mobile_pct');
      if (savedSimH) ws.style.setProperty('--sim-mobile-height', savedSimH);
    } catch {}

    let resizing = false;

    resizer.addEventListener('pointerdown', (e) => {
      resizing = true;
      resizer.classList.add('dragging');
      resizer.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    resizer.addEventListener('pointermove', (e) => {
      if (!resizing) return;
      const rect = ws.getBoundingClientRect();
      if (window.innerWidth <= 960) {
        const pct = Math.max(22, Math.min(78, ((e.clientY - rect.top) / rect.height) * 100));
        const val = `${pct.toFixed(1)}%`;
        ws.style.setProperty('--sim-mobile-height', val);
        try { localStorage.setItem('crochet_sim_mobile_pct', val); } catch {}
      } else {
        const pct = Math.max(24, Math.min(74, ((e.clientX - rect.left) / rect.width) * 100));
        const val = `${pct.toFixed(1)}%`;
        ws.style.setProperty('--left-pane-width', val);
        try { localStorage.setItem('crochet_left_pane_pct', val); } catch {}
      }
    });

    const stopResize = (e) => {
      if (!resizing) return;
      resizing = false;
      resizer.classList.remove('dragging');
      try { resizer.releasePointerCapture(e.pointerId); } catch {}
    };

    resizer.addEventListener('pointerup', stopResize);
    resizer.addEventListener('pointercancel', stopResize);

    // 雙擊分隔線一鍵重設回預設比例
    resizer.addEventListener('dblclick', () => {
      ws.style.setProperty('--left-pane-width', '47%');
      ws.style.setProperty('--sim-mobile-height', '48%');
      try {
        localStorage.removeItem('crochet_left_pane_pct');
        localStorage.removeItem('crochet_sim_mobile_pct');
      } catch {}
    });
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ====== 啟動 ======
  function init() {
    renderPalette();
    bindEvents();
    setupCanvas();
    recomputeAndRenderAll();
  }

  init();
})(window);
