// 《祁山 II：孤·臣》主持人帶本網頁互動邏輯
(function () {
  const DATA = window.QISHAN_DATA;
  const STORAGE_KEY = "qishan2_dm_whiteboard_v1";
  const LIVE_EVENT_KEY = "qishan2_live_event_v1";
  const syncChannel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("qishan2_sync_channel")
      : null;

  function emitLiveEvent(payload) {
    const msg = { ...payload, ts: Date.now() };
    if (syncChannel) {
      try {
        syncChannel.postMessage(msg);
      } catch (e) {}
    }
    try {
      localStorage.setItem(LIVE_EVENT_KEY, JSON.stringify(msg));
    } catch (e) {}
    if (window.QiShanCloudSync && payload && payload.type !== "WB_UPDATED") {
      window.QiShanCloudSync.publishEvent(msg);
    }
  }

  function openPlayerScoreboard() {
    const cloud = window.QiShanCloudSync;
    const url = cloud && cloud.roomCode
      ? `scoreboard.html?room=${encodeURIComponent(cloud.roomCode)}${cloud.brokerIdx > 0 ? `&b=${cloud.brokerIdx}` : ""}`
      : "scoreboard.html";
    window.open(url, "_blank");
  }

  function syncPlayerViewButtonsUI(mode) {
    const activeMode = mode || wbState.playerViewMode || "act1";
    const remoteViewSel = document.getElementById("remotePlayerViewSelect");
    if (remoteViewSel) remoteViewSel.value = activeMode;
    document.querySelectorAll("[data-pview]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.pview === activeMode);
    });
  }

  function broadcastPlayerViewMode(mode) {
    wbState.playerViewMode = mode || "act1";
    saveWhiteboardState();
    syncPlayerViewButtonsUI(wbState.playerViewMode);
    emitLiveEvent({ type: "SWITCH_VIEW", mode: wbState.playerViewMode });
  };

  // 預設電子白板狀態
  function getDefaultWhiteboardState() {
    const chars = {};
    DATA.characters.forEach((c) => {
      chars[c.id] = {
        reputation: 0,
        rage: 0,
        level: 1,
        protagHp: 1,
        extraAtk: 0, // 諸葛瞻額外攻擊 (0~6)
        woodenOxTokens: 0, // 諸葛瞻木牛流馬指示物 (0~2)
        secondProtagHp: 0, // 夏侯和覺醒後第二支主角部隊血量
        awakened: false,
        chosenFaction: "未覺醒",
        gen1Name: "",
        gen1Atk: 0,
        gen1Hp: 0,
        gen1SkillUsed: false,
        gen2Name: "",
        gen2Atk: 0,
        gen2Hp: 0,
        gen2SkillUsed: false,
        danShuCount: 0, // 丹書鐵券
        advRecruitCount: 0, // 高級招募令
        normRecruitCount: 0, // 普通招募令
        inheritedFlagText: "尚未結算"
      };
    });
    return {
      chars,
      regions: {
        main: "", // 主城區
        east: "", // 東門
        south: "", // 南門
        west: "", // 西門
        north: "" // 北門
      },
      tieBreakerOrder: "東-南-西-北",
      playerViewMode: "act1",
      act1Scores: {
        zhonghui: [0, 0, 0],
        xiahouhe: [0, 0, 0],
        dengai: [0, 0, 0],
        zhugezhan: [0, 0, 0],
        zhaotong: [0, 0, 0],
        jiangshu: [0, 0, 0]
      }
    };
  }

  let wbState = loadWhiteboardState();
  let currentWbFilter = "ALL";
  let currentStoryStep = 0;
  let timerInterval = null;
  let timerSeconds = 60;
  let timerRunning = false;

  function loadWhiteboardState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getDefaultWhiteboardState();
      const parsed = JSON.parse(raw);
      const def = getDefaultWhiteboardState();
      return {
        ...def,
        ...parsed,
        chars: { ...def.chars, ...(parsed.chars || {}) },
        regions: { ...def.regions, ...(parsed.regions || {}) }
      };
    } catch (e) {
      return getDefaultWhiteboardState();
    }
  }

  function saveWhiteboardState(immediateCloud = false) {
    try {
      wbState.storyStep = currentStoryStep;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(wbState));
      emitLiveEvent({ type: "WB_UPDATED" });
      if (window.QiShanCloudSync) {
        window.QiShanCloudSync.publishState(wbState, Boolean(immediateCloud));
      }
    } catch (e) {
      console.warn("Failed to save whiteboard state:", e);
    }
  }

  function updateCloudStatusBadge(info) {
    const chip = document.getElementById("cloudRoomChip");
    if (chip && info && info.roomCode) {
      const icon = info.status === "connected" ? "🟢" : info.status === "connecting" ? "🟡" : "⚪";
      chip.textContent = `${icon} ${info.roomCode}`;
    }
    const dot = document.getElementById("shareCloudDot");
    const statusText = document.getElementById("shareCloudStatusText");
    if (dot && info) {
      dot.className = `cloud-dot ${info.status || "idle"}`;
    }
    if (statusText && info) {
      if (info.status === "connected") {
        statusText.textContent = `已連線至雲端房間 ${info.roomCode}（${info.brokerName}，玩家即時同步中）`;
      } else if (info.status === "connecting") {
        statusText.textContent = info.detail || `連線至雲端房間 ${info.roomCode}...`;
      } else {
        statusText.textContent = info.detail || "目前為離線模式（僅本機分頁同步）";
      }
    }
    const bigCode = document.getElementById("shareRoomCodeBig");
    if (bigCode && info && info.roomCode) {
      bigCode.textContent = info.roomCode;
    }
    const shareOverlay = document.getElementById("shareModalOverlay");
    if (shareOverlay && shareOverlay.classList.contains("active")) {
      updateShareModalUI();
    }
  }

  // 接收來自玩家計分板（解鎖微調模式）的逆向同步 ＋ 啟動跨裝置雲端同步
  function initCrossWindowSync() {
    if (syncChannel) {
      syncChannel.onmessage = (ev) => {
        if (ev.data && ev.data.type === "WB_UPDATED") {
          wbState = loadWhiteboardState();
          renderWhiteboard();
          calculateAct1Results();
        }
      };
    }
    window.addEventListener("storage", (e) => {
      if (e.key === STORAGE_KEY) {
        wbState = loadWhiteboardState();
        renderWhiteboard();
        calculateAct1Results();
      }
    });

    if (window.QiShanCloudSync) {
      window.QiShanCloudSync.connect({
        role: "dm",
        onStatus: (info) => {
          updateCloudStatusBadge(info);
          if (info.status === "connected") {
            wbState.storyStep = currentStoryStep;
            window.QiShanCloudSync.publishState(wbState, true);
          }
        },
        onState: (remoteState) => {
          if (!remoteState || !remoteState.chars) return;
          const def = getDefaultWhiteboardState();
          wbState = {
            ...def,
            ...remoteState,
            chars: { ...def.chars, ...(remoteState.chars || {}) },
            regions: { ...def.regions, ...(remoteState.regions || {}) }
          };
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(wbState));
          } catch (e) {}
          renderWhiteboard();
          calculateAct1Results();
        },
        onPlayerRequestSync: () => {
          wbState.storyStep = currentStoryStep;
          window.QiShanCloudSync.publishState(wbState, true);
          const mins = String(Math.floor(Math.abs(timerSeconds) / 60)).padStart(2, "0");
          const secs = String(Math.abs(timerSeconds) % 60).padStart(2, "0");
          window.QiShanCloudSync.publishEvent({
            type: "TIMER_SYNC",
            formatted: `${timerSeconds < 0 ? "-" : ""}${mins}:${secs}`,
            overtime: timerSeconds <= 0
          });
          window.QiShanCloudSync.publishEvent({
            type: "STORY_STEP_SYNC",
            stepIdx: currentStoryStep
          });
        }
      });
    }
  }

  // 音效提示 (Web Audio API)
  function playBeep(freq = 880, duration = 0.25, count = 1) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      for (let i = 0; i < count; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.18, ctx.currentTime + i * 0.32);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.32 + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.32);
        osc.stop(ctx.currentTime + i * 0.32 + duration);
      }
    } catch (e) {}
  }

  // 初始化導航與頁面
  function initNavigation() {
    const navBtns = document.querySelectorAll(".nav-btn[data-tab]");
    navBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        switchTab(target);
      });
    });

    // BGM 播放器與下拉選單初始化
    initBgmPlayer();

    // 綁定所有 .bgm-cue 點擊即點即播 BGM
    document.body.addEventListener("click", (e) => {
      const cue = e.target.closest(".bgm-cue");
      if (cue && cue.dataset.bgm) {
        setBgmIndicator(cue.dataset.bgm, true);
      }
      // 圖片燈箱點擊
      const imgCard = e.target.closest("[data-lightbox]");
      if (imgCard) {
        openLightbox(imgCard.dataset.lightbox, imgCard.dataset.caption || "");
      }
    });
  }

  let currentBgmId = "";

  function formatAudioTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function initBgmPlayer() {
    const bgmSelect = document.getElementById("bgmSelect");
    const audio = document.getElementById("bgmAudio");
    if (bgmSelect) {
      bgmSelect.innerHTML = DATA.bgmList
        .map((b) => `<option value="${b.id}">${b.name} — ${b.stage}</option>`)
        .join("");
    }
    renderBgmSoundboard();

    if (!audio) return;
    audio.volume = 0.8;
    audio.loop = true;

    // 預設載入第一首《魯肅之歌》（不自動發聲，待 DM 點擊播放）
    if (DATA.bgmList.length > 0) {
      const first = DATA.bgmList[0];
      currentBgmId = first.id;
      audio.src = encodeURI(first.src);
    }

    audio.addEventListener("play", updateBgmUI);
    audio.addEventListener("pause", updateBgmUI);
    audio.addEventListener("ended", updateBgmUI);
    audio.addEventListener("loadedmetadata", updateBgmTimeUI);
    audio.addEventListener("timeupdate", updateBgmTimeUI);
  }

  function renderBgmSoundboard() {
    const grid = document.getElementById("bgmSoundboardGrid");
    if (!grid) return;
    grid.innerHTML = DATA.bgmList
      .map(
        (b, idx) => `
      <div class="bgm-track-card" data-bgm-card="${b.id}" onclick="setBgmIndicator('${b.id}', true)">
        <div class="bgm-track-info">
          <div class="bgm-track-name">${idx + 1}. ${b.name}</div>
          <div class="bgm-track-stage">${b.stage}</div>
        </div>
        <span class="bgm-track-status" data-bgm-status="${b.id}">▶ 播放</span>
      </div>
    `
      )
      .join("");
  }

  function updateBgmTimeUI() {
    const audio = document.getElementById("bgmAudio");
    const seek = document.getElementById("bgmSeek");
    const timeEl = document.getElementById("bgmTime");
    if (!audio) return;
    const cur = audio.currentTime || 0;
    const dur = audio.duration || 0;
    if (seek && dur > 0) {
      seek.value = ((cur / dur) * 100).toFixed(2);
    }
    if (timeEl) {
      timeEl.textContent = `${formatAudioTime(cur)} / ${formatAudioTime(dur)}`;
    }
  }

  function updateBgmUI() {
    const audio = document.getElementById("bgmAudio");
    const playBtn = document.getElementById("bgmPlayBtn");
    const bar = document.getElementById("bgmBar");
    const isPlaying = Boolean(audio && !audio.paused && !audio.ended);

    if (playBtn) {
      playBtn.textContent = isPlaying ? "⏸ 暫停" : "▶ 播放";
    }
    if (bar) {
      bar.classList.toggle("is-playing", isPlaying);
    }

    // 同步高亮頁面中所有對應的 .bgm-cue 標籤
    document.querySelectorAll(".bgm-cue[data-bgm]").forEach((el) => {
      const match = el.dataset.bgm === currentBgmId && isPlaying;
      el.classList.toggle("playing", match);
    });

    // 同步更新總覽頁 19 首 BGM 音效控場台狀態
    document.querySelectorAll("[data-bgm-card]").forEach((card) => {
      const id = card.getAttribute("data-bgm-card");
      const active = id === currentBgmId && isPlaying;
      card.classList.toggle("playing", active);
      const statusEl = card.querySelector("[data-bgm-status]");
      if (statusEl) {
        statusEl.textContent = active ? "⏸ 播放中" : id === currentBgmId ? "▶ 繼續" : "▶ 播放";
      }
    });
  }

  function selectAndPlayBgm(bgmId) {
    setBgmIndicator(bgmId, false);
  };

  function toggleBgmPlay() {
    const audio = document.getElementById("bgmAudio");
    if (!audio) return;
    if (!audio.src && DATA.bgmList.length > 0) {
      const first = DATA.bgmList[0];
      currentBgmId = first.id;
      audio.src = encodeURI(first.src);
    }
    if (audio.paused) {
      audio.play().catch((err) => console.warn("BGM play blocked:", err));
    } else {
      audio.pause();
    }
  };

  function restartBgm() {
    const audio = document.getElementById("bgmAudio");
    if (!audio) return;
    audio.currentTime = 0;
    audio.play().catch((err) => console.warn("BGM play blocked:", err));
  };

  function toggleBgmLoop() {
    const audio = document.getElementById("bgmAudio");
    const btn = document.getElementById("bgmLoopBtn");
    if (!audio) return;
    audio.loop = !audio.loop;
    if (btn) {
      btn.classList.toggle("active", audio.loop);
      btn.textContent = audio.loop ? "🔁" : "➡️";
    }
  };

  function seekBgm(percent) {
    const audio = document.getElementById("bgmAudio");
    if (!audio || !audio.duration) return;
    audio.currentTime = (Number(percent) / 100) * audio.duration;
  };

  function setBgmVolume(val) {
    const audio = document.getElementById("bgmAudio");
    if (!audio) return;
    audio.volume = Math.max(0, Math.min(1, Number(val)));
  };

  function switchTab(tabId) {
    const layout = document.getElementById("appLayout");
    if (layout && layout.classList.contains("wb-full-mode")) {
      // 若在全版白板模式下點擊左側導航或頂部速查，自動切回雙欄半屏以便同時看內容與白板
      setWhiteboardSize("wide");
    }
    document.querySelectorAll(".nav-btn[data-tab]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tab") === tabId);
    });
    document.querySelectorAll(".tab-section").forEach((sec) => {
      sec.classList.toggle("active", sec.id === tabId);
    });

    // 當主持人點擊左側「第一幕 / 第二幕 / 第三幕 / 第四幕」流程頁籤時，自動連動切換玩家端的計分板幕次！
    const tabToPlayerMode = {
      "tab-act1": "act1",
      "tab-act2": "act2",
      "tab-act3": "act3map",
      "tab-act4": "act4"
    };
    if (tabToPlayerMode[tabId]) {
      broadcastPlayerViewMode(tabToPlayerMode[tabId]);
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  function setBgmIndicator(bgmIdOrText, toggleIfSame = false) {
    const bgmSelect = document.getElementById("bgmSelect");
    const audio = document.getElementById("bgmAudio");
    const found = DATA.bgmList.find(
      (b) => b.id === bgmIdOrText || b.name.includes(bgmIdOrText)
    );
    if (!found) return;

    if (bgmSelect) {
      bgmSelect.value = found.id;
    }

    if (audio && found.src) {
      if (currentBgmId === found.id && toggleIfSame) {
        if (audio.paused) {
          audio.play().catch((err) => console.warn("BGM play error:", err));
        } else {
          audio.pause();
        }
      } else {
        currentBgmId = found.id;
        audio.src = encodeURI(found.src);
        audio.currentTime = 0;
        audio.play().catch((err) => console.warn("BGM play error:", err));
      }
    }

    const bar = document.querySelector(".bgm-bar");
    if (bar) {
      bar.style.transform = "scale(1.03)";
      setTimeout(() => (bar.style.transform = "scale(1)"), 180);
    }
    updateBgmUI();
  };

  // 收合／展開左側流程導航欄
  function toggleSidebar() {
    const layout = document.getElementById("appLayout");
    const btn = document.getElementById("sidebarToggleBtn");
    if (!layout) return;
    layout.classList.toggle("sidebar-collapsed");
    if (btn) {
      btn.classList.toggle("active", !layout.classList.contains("sidebar-collapsed"));
    }
  };

  // 切換右側常駐電子白板顯示／隱藏
  function toggleWhiteboard() {
    const layout = document.getElementById("appLayout");
    const btn = document.getElementById("wbToggleBtn");
    layout.classList.toggle("with-whiteboard");
    btn.classList.toggle("active", layout.classList.contains("with-whiteboard"));
  };

  // 切換電子白板尺寸模式：normal (單欄 340px) / wide (雙欄半屏 580px) / full (全版白板主控)
  function setWhiteboardSize(mode) {
    const layout = document.getElementById("appLayout");
    const wbBtn = document.getElementById("wbToggleBtn");
    if (!layout) return;
    layout.classList.add("with-whiteboard");
    if (wbBtn) wbBtn.classList.add("active");

    document.querySelectorAll("#wbSizeControls .wb-size-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.size === mode);
    });

    if (mode === "full") {
      layout.classList.add("wb-full-mode");
    } else {
      layout.classList.remove("wb-full-mode");
      const targetWidth = mode === "wide" ? "min(590px, 56vw)" : "340px";
      layout.style.setProperty("--wb-w", targetWidth);
    }
  };

  // 初始化電子白板左側邊緣自由拖曳拉桿（支援電腦滑鼠與平板觸控）
  function initWhiteboardResizer() {
    const resizer = document.getElementById("wbResizer");
    const layout = document.getElementById("appLayout");
    if (!resizer || !layout) return;

    let isDragging = false;

    const onMove = (clientX) => {
      if (!isDragging) return;
      const newWidth = Math.max(280, Math.min(window.innerWidth * 0.82, window.innerWidth - clientX));
      layout.classList.remove("wb-full-mode");
      layout.style.setProperty("--wb-w", `${Math.round(newWidth)}px`);
      document.querySelectorAll("#wbSizeControls .wb-size-btn").forEach((b) => {
        b.classList.remove("active");
      });
    };

    const stopDrag = () => {
      if (!isDragging) return;
      isDragging = false;
      resizer.classList.remove("dragging");
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    resizer.addEventListener("mousedown", (e) => {
      isDragging = true;
      resizer.classList.add("dragging");
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (isDragging) onMove(e.clientX);
    });

    window.addEventListener("mouseup", stopDrag);

    resizer.addEventListener(
      "touchstart",
      () => {
        isDragging = true;
        resizer.classList.add("dragging");
      },
      { passive: true }
    );

    window.addEventListener(
      "touchmove",
      (e) => {
        if (isDragging && e.touches && e.touches[0]) {
          onMove(e.touches[0].clientX);
        }
      },
      { passive: true }
    );

    window.addEventListener("touchend", stopDrag);
  }

  function filterWhiteboardChar(charId) {
    currentWbFilter = charId || "ALL";
    document.querySelectorAll("#wbFilterBar .wb-filter-chip").forEach((b) => {
      b.classList.toggle("active", b.dataset.wbchar === currentWbFilter);
    });
    renderWhiteboard();
  };

  // 渲染電子白板
  function renderWhiteboard() {
    const container = document.getElementById("wbCharsContainer");
    if (!container) return;

    // 計算各角色佔領區域數
    const regionCounts = {};
    DATA.characters.forEach((c) => (regionCounts[c.id] = 0));
    Object.values(wbState.regions).forEach((ownerId) => {
      if (ownerId && regionCounts[ownerId] !== undefined) {
        regionCounts[ownerId]++;
      }
    });

    const generalOptions =
      `<option value="">-- 未上場武將 --</option>` +
      DATA.generals
        .map(
          (g) =>
            `<option value="${g.name}">[${g.faction}/${g.rarity[0]}] ${g.name} (${g.atk}攻/${g.hp}血)</option>`
        )
        .join("");

    // 計算聲望行動順位 (1~6順) 與同聲望猜拳標記
    const repSorted = [...DATA.characters]
      .map((c) => ({ char: c, rep: Number(wbState.chars[c.id]?.reputation) || 0 }))
      .sort((a, b) => b.rep - a.rep);

    const repFreq = {};
    repSorted.forEach((item) => {
      repFreq[item.rep] = (repFreq[item.rep] || 0) + 1;
    });

    const repRankMap = {};
    let curRank = 1;
    repSorted.forEach((item, idx) => {
      if (idx > 0 && item.rep < repSorted[idx - 1].rep) {
        curRank = idx + 1;
      }
      const isTied = repFreq[item.rep] > 1;
      repRankMap[item.char.id] = {
        orderNum: idx + 1,
        displayRank: curRank,
        isTied,
        label: isTied ? `🎲並列${curRank}順` : `⚡${idx + 1}順`
      };
    });

    const dmStrip = document.getElementById("dmTurnOrderStrip");
    if (dmStrip) {
      dmStrip.innerHTML =
        `<div style="color:var(--gold-bright);font-weight:700;margin-bottom:2px;">⚡ 聲望行動/選號順位（高→低）：</div>` +
        `<div style="display:flex;flex-wrap:wrap;gap:0.25rem 0.45rem;">` +
        repSorted
          .map((item, idx) => {
            const rInfo = repRankMap[item.char.id];
            return `<span style="color:${rInfo.isTied ? "#fbd38d" : "var(--text-main)"};"><b>${
              rInfo.isTied ? `🎲${rInfo.displayRank}順` : `${idx + 1}順`
            }</b> ${item.char.name}(<b style="color:var(--gold-bright);">${item.rep}</b>)</span>`;
          })
          .join(`<span style="color:var(--gold-dim);">▸</span>`) +
        `</div>`;
    }

    let visibleChars = DATA.characters;
    if (currentWbFilter === "SORT_REP") {
      visibleChars = repSorted.map((item) => item.char);
    } else if (currentWbFilter !== "ALL") {
      visibleChars = DATA.characters.filter((c) => c.id === currentWbFilter);
    }

    container.innerHTML = visibleChars
      .map((c) => {
        const st = wbState.chars[c.id];
        const totalAtk = c.id === "zhugezhan" ? st.level + st.extraAtk : st.level;
        const regCount = regionCounts[c.id] || 0;
        const finalScore = st.reputation * regCount;
        const rInfo = repRankMap[c.id];

        return `
        <div class="wb-char-card">
          <div class="wb-char-header">
            <div class="wb-char-name">
              <span class="badge ${rInfo.isTied ? "badge-yellow" : "badge-solo"}" style="font-size:0.65rem;padding:0.05rem 0.35rem;">${rInfo.label}</span>
              <span>${c.name}</span>
              <span class="badge ${c.surfaceFaction === "蜀漢" ? "badge-shu" : "badge-wei"}">${c.surfaceFaction}</span>
              ${st.awakened ? `<span class="badge badge-solo">已覺醒</span>` : ""}
            </div>
            <div style="font-size:0.78rem; color:var(--gold-bright); font-weight:700;">
              佔領 ${regCount} 區 ｜ 總分：<span style="font-size:0.95rem;color:#fff;">${finalScore}</span>
            </div>
          </div>

          <!-- 核心三維：聲望、怒氣、人物等級 -->
          <div class="wb-stat-row">
            <div class="wb-stat-box">
              <div class="wb-stat-label">
                <span>聲望</span>
                <span style="cursor:pointer;color:var(--gold-primary);" onclick="adjustCharStat('${c.id}','reputation',15)" title="+15大戰獲勝">+15</span>
                <span style="cursor:pointer;color:var(--danger);" onclick="adjustCharStat('${c.id}','reputation',-20)" title="-20覺醒">-20</span>
              </div>
              <div class="wb-stepper">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','reputation',-1)">-</button>
                <input type="number" value="${st.reputation}" onchange="setCharStat('${c.id}','reputation',this.value)">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','reputation',1)">+</button>
              </div>
            </div>

            <div class="wb-stat-box">
              <div class="wb-stat-label">
                <span>怒氣</span>
                <span style="cursor:pointer;color:var(--danger);" onclick="adjustCharStat('${c.id}','rage',-5)" title="消耗5怒氣發起大戰">-5戰</span>
              </div>
              <div class="wb-stepper">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','rage',-1)">-</button>
                <input type="number" value="${st.rage}" onchange="setCharStat('${c.id}','rage',this.value)">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','rage',1)">+</button>
              </div>
            </div>

            <div class="wb-stat-box">
              <div class="wb-stat-label">
                <span>等級(上限6)</span>
                <span style="color:var(--gold-bright);">攻${totalAtk}</span>
              </div>
              <div class="wb-stepper">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','level',-1)">-</button>
                <input type="number" min="1" max="6" value="${st.level}" onchange="setCharStat('${c.id}','level',this.value)">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','level',1)">+</button>
              </div>
            </div>
          </div>

          <!-- 主角血量 ＆ 角色專屬指示物 -->
          <div class="wb-stat-row" style="grid-template-columns: 1.2fr 1.8fr;">
            <div class="wb-stat-box">
              <div class="wb-stat-label">
                <span>主角血量(上限${st.level})</span>
                <span style="cursor:pointer;color:var(--success);" onclick="setCharStat('${c.id}','protagHp',${st.level})">回滿</span>
              </div>
              <div class="wb-stepper">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','protagHp',-1)">-</button>
                <input type="number" min="0" max="6" value="${st.protagHp}" onchange="setCharStat('${c.id}','protagHp',this.value)">
                <button class="mini-btn" onclick="adjustCharStat('${c.id}','protagHp',1)">+</button>
              </div>
            </div>

            <div class="wb-stat-box">
              ${
                c.id === "zhugezhan"
                  ? `<div class="wb-stat-label">
                      <span>額外攻(上限6): <b>+${st.extraAtk}</b></span>
                      <span>木牛指示物: <b>${st.woodenOxTokens}</b>/3</span>
                    </div>
                    <div style="display:flex;gap:0.35rem;margin-top:0.15rem;">
                      <button class="mini-btn" style="width:auto;padding:0 6px;" onclick="adjustCharStat('zhugezhan','extraAtk',1)">額外攻+1</button>
                      <button class="mini-btn" style="width:auto;padding:0 6px;" onclick="adjustCharStat('zhugezhan','extraAtk',-1)">-1</button>
                      <button class="mini-btn" style="width:auto;padding:0 6px;" onclick="addWoodenOxToken()">兵法+1指示物</button>
                    </div>`
                  : c.id === "xiahouhe"
                  ? `<div class="wb-stat-label">
                      <span>覺醒第2主角血量</span>
                      <span style="cursor:pointer;color:var(--success);" onclick="setCharStat('xiahouhe','secondProtagHp',${st.level})">上場回滿</span>
                    </div>
                    <div class="wb-stepper">
                      <button class="mini-btn" onclick="adjustCharStat('xiahouhe','secondProtagHp',-1)">-</button>
                      <input type="number" min="0" max="6" value="${st.secondProtagHp}" onchange="setCharStat('xiahouhe','secondProtagHp',this.value)">
                      <button class="mini-btn" onclick="adjustCharStat('xiahouhe','secondProtagHp',1)">+</button>
                    </div>`
                  : `<div class="wb-stat-label">
                      <span>覺醒志向／陣營</span>
                      <label style="cursor:pointer;"><input type="checkbox" ${st.awakened ? "checked" : ""} onchange="toggleAwaken('${c.id}', this.checked)"> 覺醒</label>
                    </div>
                    <input type="text" value="${st.chosenFaction}" placeholder="未覺醒 / 獨贏 / 司馬" style="padding:0.18rem 0.4rem;font-size:0.75rem;" onchange="setCharStat('${c.id}','chosenFaction',this.value)">`
              }
            </div>
          </div>

          <!-- 武將一 ＆ 武將二 -->
          <div class="wb-generals-row">
            <div class="wb-general-slot">
              <div style="display:flex;justify-content:space-between;margin-bottom:2px;">
                <span>武將一</span>
                <label style="cursor:pointer;color:var(--gold-primary);">
                  <input type="checkbox" ${st.gen1SkillUsed ? "checked" : ""} onchange="setCharStat('${c.id}','gen1SkillUsed',this.checked)"> 技能已用○
                </label>
              </div>
              <select onchange="selectGeneralSlot('${c.id}', 1, this.value)">
                ${generalOptions.replace(`value="${st.gen1Name}"`, `value="${st.gen1Name}" selected`)}
              </select>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span>攻:${st.gen1Atk}</span>
                <div style="display:flex;align-items:center;gap:3px;">
                  <span>血:</span>
                  <button class="mini-btn" style="width:18px;height:18px;" onclick="adjustCharStat('${c.id}','gen1Hp',-1)">-</button>
                  <b>${st.gen1Hp}</b>
                  <button class="mini-btn" style="width:18px;height:18px;" onclick="adjustCharStat('${c.id}','gen1Hp',1)">+</button>
                </div>
              </div>
            </div>

            <div class="wb-general-slot">
              <div style="display:flex;justify-content:space-between;margin-bottom:2px;">
                <span>武將二</span>
                <label style="cursor:pointer;color:var(--gold-primary);">
                  <input type="checkbox" ${st.gen2SkillUsed ? "checked" : ""} onchange="setCharStat('${c.id}','gen2SkillUsed',this.checked)"> 技能已用○
                </label>
              </div>
              <select onchange="selectGeneralSlot('${c.id}', 2, this.value)">
                ${generalOptions.replace(`value="${st.gen2Name}"`, `value="${st.gen2Name}" selected`)}
              </select>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
                <span>攻:${st.gen2Atk}</span>
                <div style="display:flex;align-items:center;gap:3px;">
                  <span>血:</span>
                  <button class="mini-btn" style="width:18px;height:18px;" onclick="adjustCharStat('${c.id}','gen2Hp',-1)">-</button>
                  <b>${st.gen2Hp}</b>
                  <button class="mini-btn" style="width:18px;height:18px;" onclick="adjustCharStat('${c.id}','gen2Hp',1)">+</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;
      })
      .join("");

    // 更新五區佔領下拉選單
    const regionIds = ["main", "east", "west", "south", "north"];
    regionIds.forEach((rKey) => {
      const sel = document.getElementById(`regionOwner_${rKey}`);
      if (sel) {
        sel.value = wbState.regions[rKey] || "";
      }
    });

    // 同步主持人端「玩家畫面」按鈕與下拉選單狀態
    syncPlayerViewButtonsUI(wbState.playerViewMode || "act1");

    renderFinalScoreboard();
  }
  window.renderWhiteboard = renderWhiteboard;

  function adjustCharStat(charId, field, delta) {
    const st = wbState.chars[charId];
    if (!st) return;
    let next = (Number(st[field]) || 0) + Number(delta);
    if (field === "level") {
      next = Math.max(1, Math.min(6, next));
    } else if (field === "extraAtk") {
      next = Math.max(0, Math.min(6, next));
    } else if (field === "protagHp" || field === "secondProtagHp" || field === "gen1Hp" || field === "gen2Hp" || field === "rage") {
      next = Math.max(0, next);
    }
    st[field] = next;
    saveWhiteboardState();
    renderWhiteboard();
  };

  function setCharStat(charId, field, val) {
    const st = wbState.chars[charId];
    if (!st) return;
    if (typeof st[field] === "boolean") {
      st[field] = Boolean(val);
    } else if (typeof st[field] === "number") {
      st[field] = Number(val) || 0;
    } else {
      st[field] = val;
    }
    saveWhiteboardState();
    renderWhiteboard();
  };

  function toggleAwaken(charId, checked) {
    const st = wbState.chars[charId];
    if (!st) return;
    if (checked && !st.awakened) {
      if (confirm(`確定讓【${DATA.characters.find((c) => c.id === charId).name}】覺醒並自動扣除 20 聲望嗎？`)) {
        st.reputation -= 20;
        st.awakened = true;
      } else {
        renderWhiteboard();
        return;
      }
    } else {
      st.awakened = checked;
    }
    saveWhiteboardState();
    renderWhiteboard();
  };

  // 諸葛瞻木牛流馬指示物邏輯
  function addWoodenOxToken() {
    const st = wbState.chars.zhugezhan;
    st.woodenOxTokens = (st.woodenOxTokens || 0) + 1;
    // 未滿3級時每3個升1級；滿級後每2個加1額外攻擊(上限6)
    if (st.level < 3 && st.woodenOxTokens >= 3) {
      st.woodenOxTokens = 0;
      st.level += 1;
      alert("【木牛流馬】諸葛瞻湊滿 3 個指示物，人物等級 +1（指示物回收）！");
    } else if (st.level >= 3 && st.woodenOxTokens >= 2) {
      st.woodenOxTokens = 0;
      if (st.extraAtk < 6) {
        st.extraAtk += 1;
        alert(`【木牛流馬】諸葛瞻湊滿 2 個指示物，額外攻擊力 +1（目前額外攻擊 +${st.extraAtk}，指示物回收）！`);
      } else {
        alert("諸葛瞻額外攻擊力已達上限 +6！");
      }
    }
    saveWhiteboardState();
    renderWhiteboard();
  };

  function selectGeneralSlot(charId, slotNum, genName) {
    const st = wbState.chars[charId];
    const g = DATA.generals.find((item) => item.name === genName);
    if (slotNum === 1) {
      st.gen1Name = genName;
      st.gen1Atk = g ? g.atk : 0;
      st.gen1Hp = g ? g.hp : 0;
      st.gen1SkillUsed = false;
    } else {
      st.gen2Name = genName;
      st.gen2Atk = g ? g.atk : 0;
      st.gen2Hp = g ? g.hp : 0;
      st.gen2SkillUsed = false;
    }
    if (g && g.errata) {
      alert("⚠️ 勘誤提醒：【邱建】面板已由 3攻/4血 改為 6攻/6血！");
    }
    if (g && g.name === "楊欣") {
      alert("📢 提醒：【楊欣 (2攻/7血)】上場時技能視為自動釋放，請立即告知全場（只有楊欣所在區的其餘部隊不會被攻擊）！");
    }
    saveWhiteboardState();
    renderWhiteboard();
  };

  function setRegionOwner(regionKey, charId) {
    wbState.regions[regionKey] = charId;
    saveWhiteboardState();
    renderWhiteboard();
  };

  function resetWhiteboard() {
    if (confirm("確定要清空並重置所有角色的電子白板數據嗎？")) {
      wbState = getDefaultWhiteboardState();
      saveWhiteboardState();
      renderWhiteboard();
    }
  };

  // 第四幕最終得分排行榜與平手權重判定
  function renderFinalScoreboard() {
    const tbody = document.getElementById("finalScoreTableBody");
    if (!tbody) return;

    const orderMap = {
      "東-南-西-北": ["main", "east", "south", "west", "north"],
      "東-北-西-南": ["main", "east", "north", "west", "south"],
      "南-西-北-東": ["main", "south", "west", "north", "east"],
      "南-東-北-西": ["main", "south", "east", "north", "west"],
      "西-北-東-南": ["main", "west", "north", "east", "south"],
      "西-南-東-北": ["main", "west", "south", "east", "north"],
      "北-東-南-西": ["main", "north", "east", "south", "west"],
      "北-西-南-東": ["main", "north", "west", "south", "east"]
    };
    const priorityRegions = orderMap[wbState.tieBreakerOrder] || orderMap["東-南-西-北"];
    const regionNames = { main: "主城區", east: "東門", south: "南門", west: "西門", north: "北門" };

    const rows = DATA.characters.map((c) => {
      const st = wbState.chars[c.id];
      const owned = Object.entries(wbState.regions)
        .filter(([, owner]) => owner === c.id)
        .map(([k]) => k);
      const score = st.reputation * owned.length;
      // 計算平手權重值
      let tieWeight = 0;
      priorityRegions.forEach((rKey, idx) => {
        if (owned.includes(rKey)) {
          tieWeight += Math.pow(10, 5 - idx);
        }
      });
      return {
        char: c,
        reputation: st.reputation,
        ownedKeys: owned,
        ownedLabels: owned.map((k) => regionNames[k]).join("、") || "無",
        score,
        tieWeight
      };
    });

    rows.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.tieWeight !== a.tieWeight) return b.tieWeight - a.tieWeight;
      return b.reputation - a.reputation;
    });

    tbody.innerHTML = rows
      .map(
        (r, i) => `
      <tr style="${i === 0 && r.score > 0 ? "background:rgba(212,175,106,0.16);font-weight:700;" : ""}">
        <td>${i === 0 && r.score > 0 ? "👑 第 1 名" : `第 ${i + 1} 名`}</td>
        <td>${r.char.name}</td>
        <td>${r.reputation}</td>
        <td>${r.ownedKeys.length} 區（${r.ownedLabels}）</td>
        <td style="color:var(--gold-bright);font-size:1.05rem;">${r.score}</td>
      </tr>
    `
      )
      .join("");
  }

  function updateTieBreakerOrder(val) {
    wbState.tieBreakerOrder = val;
    saveWhiteboardState();
    renderFinalScoreboard();
  };

  // 第一幕：諸葛長牌（鬥十四）三輪計分與聲望自動結算器
  function updateAct1Score(charId, roundIdx, val) {
    if (!wbState.act1Scores[charId]) wbState.act1Scores[charId] = [0, 0, 0];
    wbState.act1Scores[charId][roundIdx] = Number(val) || 0;
    saveWhiteboardState();
    calculateAct1Results();
  };

  function calculateAct1Results() {
    const list = DATA.characters.map((c) => {
      const rounds = wbState.act1Scores[c.id] || [0, 0, 0];
      const total = rounds[0] + rounds[1] + rounds[2];
      return { id: c.id, name: c.name, rounds, total, repReward: 3 };
    });

    // 排序計算排名（含 QA#4 平分規則：1、2平分都拿5；3、4平分則3、4、5、6都拿3）
    const sorted = [...list].sort((a, b) => b.total - a.total);
    const s0 = sorted[0].total;
    const s1 = sorted[1].total;
    const s2 = sorted[2].total;
    const s3 = sorted[3].total;

    sorted.forEach((item, idx) => {
      if (idx === 0) {
        item.repReward = 5;
      } else if (idx === 1) {
        item.repReward = s1 === s0 ? 5 : 4;
      } else if (idx === 2) {
        if (s2 === s0) item.repReward = 5;
        else if (s2 === s3) item.repReward = 3; // QA#4: 如果3、4平分，那麼3、4、5、6都獲得3聲望
        else item.repReward = 4;
      } else {
        item.repReward = 3;
      }
    });

    list.forEach((item) => {
      const totalEl = document.getElementById(`act1Total_${item.id}`);
      const repEl = document.getElementById(`act1Rep_${item.id}`);
      if (totalEl) totalEl.textContent = item.total;
      if (repEl) repEl.textContent = `+${item.repReward} 聲望`;
    });

    return list;
  }
  window.calculateAct1Results = calculateAct1Results;

  function applyAct1RepToWhiteboard() {
    const list = calculateAct1Results();
    if (!confirm("確定將第一幕【諸葛長牌】結算的聲望（+5/+4/+3）寫入電子白板嗎？")) return;
    list.forEach((item) => {
      wbState.chars[item.id].reputation += item.repReward;
    });
    saveWhiteboardState();
    renderWhiteboard();
    alert("已成功將第一幕聲望加入電子白板！");
  };

  // 第二幕結束：剩餘物資轉聲望 ＆ 軍營減半繼承計算器
  function calcAct2Settlement(charId) {
    const troopsCard = Number(document.getElementById(`a2Card_${charId}`)?.value) || 0;
    const food = Number(document.getElementById(`a2Food_${charId}`)?.value) || 0;
    const tactics = Number(document.getElementById(`a2Tactic_${charId}`)?.value) || 0;
    const fieldUnits = Number(document.getElementById(`a2Unit_${charId}`)?.value) || 0;

    const c1 = Number(document.getElementById(`a2Camp1_${charId}`)?.value) || 0;
    const c2 = Number(document.getElementById(`a2Camp2_${charId}`)?.value) || 0;
    const c3 = Number(document.getElementById(`a2Camp3_${charId}`)?.value) || 0;

    const repGain = troopsCard * 1 + food * 1 + tactics * 2 + Math.floor(fieldUnits / 2);
    const totalCampLevel = c1 * 1 + c2 * 2 + c3 * 3;
    const inheritedLevel = Math.ceil(totalCampLevel / 2);

    // 拆解為最高等級旗幟（不超過3級視為1面旗幟，例如4級=1面3級+1面1級）
    let rem = inheritedLevel;
    const flags = [];
    while (rem > 0) {
      const f = Math.min(3, rem);
      flags.push(`${f}級旗幟×1`);
      rem -= f;
    }
    const flagStr = flags.length ? `${inheritedLevel}級（${flags.join("＋")}）` : "無旗幟繼承";

    const repSpan = document.getElementById(`a2RepResult_${charId}`);
    const flagSpan = document.getElementById(`a2FlagResult_${charId}`);
    if (repSpan) repSpan.textContent = `+${repGain} 聲望`;
    if (flagSpan) flagSpan.textContent = flagStr;

    return { repGain, flagStr };
  };

  function applyAct2RepToWhiteboard() {
    if (!confirm("確定將第二幕結束回收物資計算出的聲望，全部累加至電子白板嗎？")) return;
    DATA.characters.forEach((c) => {
      const res = calcAct2Settlement(c.id);
      wbState.chars[c.id].reputation += res.repGain;
      wbState.chars[c.id].inheritedFlagText = res.flagStr;
    });
    saveWhiteboardState();
    renderWhiteboard();
    alert("已將第二幕補償聲望與繼承旗幟記錄至電子白板！");
  };

  // 第三幕：說書互動演繹地圖
  function initStoryMap() {
    const stepListEl = document.getElementById("storyStepList");
    if (!stepListEl) return;

    stepListEl.innerHTML = DATA.storytellingSteps
      .map(
        (s, idx) => `
      <div class="story-step-item ${idx === 0 ? "active" : ""}" id="storyStepItem_${idx}" onclick="goToStoryStep(${idx})">
        <div class="story-step-num">
          <span>步驟 ${s.step}：${s.title}</span>
          <span>點擊定位 ▶</span>
        </div>
        <div class="dm-line" style="font-size:0.88rem;white-space:pre-line;">${s.narration}</div>
        <div class="warn-line" style="font-size:0.82rem;margin-top:0.35rem;">${s.actionNote}</div>
      </div>
    `
      )
      .join("");

    goToStoryStep(0);
  };

  function goToStoryStep(stepIdx) {
    if (stepIdx < 0 || stepIdx >= DATA.storytellingSteps.length) return;
    currentStoryStep = stepIdx;
    const stepData = DATA.storytellingSteps[stepIdx];

    // 高亮當前步驟卡片
    document.querySelectorAll(".story-step-item").forEach((el, idx) => {
      el.classList.toggle("active", idx === stepIdx);
    });
    const activeItem = document.getElementById(`storyStepItem_${stepIdx}`);
    if (activeItem) {
      activeItem.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    // 更新地圖下方當前台詞面板
    const currentTitleEl = document.getElementById("storyCurrentTitle");
    const currentNarrationEl = document.getElementById("storyCurrentNarration");
    const currentActionEl = document.getElementById("storyCurrentAction");
    if (currentTitleEl) currentTitleEl.textContent = `步驟 ${stepData.step} / ${DATA.storytellingSteps.length - 1}：${stepData.title}`;
    if (currentNarrationEl) currentNarrationEl.textContent = stepData.narration;
    if (currentActionEl) currentActionEl.textContent = stepData.actionNote;

    // 動畫移動 6 枚棋子
    Object.entries(stepData.tokens).forEach(([tokenKey, cfg]) => {
      const tokenEl = document.getElementById(`mapToken_${tokenKey}`);
      if (!tokenEl) return;
      tokenEl.style.left = `${cfg.x}%`;
      tokenEl.style.top = `${cfg.y}%`;
      tokenEl.textContent = cfg.label;
      tokenEl.className = `map-token ${cfg.style} ${cfg.visible ? "" : "hidden"}`;
    });

    // 同步至玩家計分板的第三幕地圖模式
    emitLiveEvent({ type: "STORY_STEP_SYNC", stepIdx });
  };

  function nextStoryStep(delta) {
    goToStoryStep(currentStoryStep + delta);
  };

  // 1分鐘沙漏計時器
  function toggleTimerWidget() {
    const w = document.getElementById("timerWidget");
    w.classList.toggle("active");
  };

  function updateTimerDisplay() {
    const disp = document.getElementById("timerDisplay");
    if (!disp) return;
    const absSec = Math.abs(timerSeconds);
    const m = String(Math.floor(absSec / 60)).padStart(2, "0");
    const s = String(absSec % 60).padStart(2, "0");
    const formatted = `${timerSeconds < 0 ? "-" : ""}${m}:${s}`;
    const overtime = timerSeconds <= 0;
    disp.textContent = formatted;
    disp.classList.toggle("overtime", overtime);
    emitLiveEvent({ type: "TIMER_SYNC", formatted, overtime });
  }

  function startHourglass() {
    if (timerRunning) return;
    timerRunning = true;
    timerInterval = setInterval(() => {
      timerSeconds--;
      updateTimerDisplay();
      if (timerSeconds === 0) {
        playBeep(920, 0.3, 3);
      }
    }, 1000);
  };

  function pauseHourglass() {
    timerRunning = false;
    if (timerInterval) clearInterval(timerInterval);
  };

  function resetHourglass(sec = 60) {
    pauseHourglass();
    timerSeconds = sec;
    updateTimerDisplay();
  };

  function overtimeBuyMinute() {
    const charId = document.getElementById("timerCharSelect")?.value;
    if (!charId) return;
    wbState.chars[charId].reputation -= 1;
    timerSeconds += 60;
    updateTimerDisplay();
    saveWhiteboardState();
    renderWhiteboard();
  };

  // 0/1/2 大機制攻擊骰子投擲器
  function toggleDiceWidget() {
    const w = document.getElementById("diceWidget");
    w.classList.toggle("active");
  };

  function rollZeroOneTwoDice(countOverride) {
    const input = document.getElementById("diceCountInput");
    const count = countOverride || Math.max(1, Math.min(20, Number(input?.value) || 3));
    if (input && countOverride) input.value = countOverride;

    const tray = document.getElementById("diceTray");
    const summary = document.getElementById("diceSummary");
    if (!tray || !summary) return;

    const faces = [0, 1, 2];
    const results = [];
    let zeroCount = 0;
    for (let i = 0; i < count; i++) {
      const r = faces[Math.floor(Math.random() * 3)];
      results.push(r);
      if (r === 0) zeroCount++;
    }

    const finalDamage = zeroCount > 0 ? zeroCount : 1; // 保底1點傷害
    tray.innerHTML = results
      .map(
        (num) =>
          `<div class="die-cube ${num === 0 ? "hit-zero" : ""}">${num}</div>`
      )
      .join("");

    summary.innerHTML =
      zeroCount > 0
        ? `共投擲 <b>${count}</b> 顆骰子，出現 <b style="color:#feb2b2;">${zeroCount} 個 0</b> → 造成 <span style="font-size:1.25rem;color:var(--gold-bright);font-weight:800;">${finalDamage} 點傷害</span>！`
        : `共投擲 <b>${count}</b> 顆骰子，出現 0 個 0 → 觸發<b>保底規則</b>，造成 <span style="font-size:1.25rem;color:var(--gold-bright);font-weight:800;">1 點保底傷害</span>！`;
    playBeep(520, 0.08, 1);
    emitLiveEvent({ type: "DICE_SYNC", results, finalDamage });
  };

  // 武將資料庫渲染與篩選
  function renderGeneralsList() {
    const container = document.getElementById("generalsGrid");
    if (!container) return;
    const kw = (document.getElementById("generalSearchInput")?.value || "").trim().toLowerCase();
    const factionFilter = document.getElementById("generalFactionFilter")?.value || "ALL";
    const rarityFilter = document.getElementById("generalRarityFilter")?.value || "ALL";

    const filtered = DATA.generals.filter((g) => {
      if (factionFilter !== "ALL" && g.faction !== factionFilter) return false;
      if (rarityFilter !== "ALL" && g.rarity !== rarityFilter) return false;
      if (kw && !(`${g.name} ${g.note} ${g.timing}`.toLowerCase().includes(kw))) return false;
      return true;
    });

    container.innerHTML = filtered
      .map((g) => {
        const rarityBadge =
          g.rarity === "紅卡"
            ? "badge-red"
            : g.rarity === "黃卡"
            ? "badge-yellow"
            : g.rarity === "藍卡"
            ? "badge-blue"
            : "badge-solo";
        const factionBadge = g.faction === "漢" ? "badge-shu" : g.faction === "魏" ? "badge-wei" : "badge-solo";
        return `
        <div class="card ${g.errata ? "gold-border" : ""}" style="margin-bottom:0; ${g.errata ? "border:2px solid #fc8181;" : ""}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;">
            <div style="display:flex;align-items:center;gap:0.45rem;">
              <span class="badge ${factionBadge}">${g.faction}</span>
              <span class="badge ${rarityBadge}">${g.rarity}</span>
              <strong style="font-size:1.1rem;color:var(--gold-bright);">${g.name}</strong>
            </div>
            <div style="font-weight:800;font-size:0.95rem;color:#fff;background:rgba(0,0,0,0.4);padding:0.2rem 0.6rem;border-radius:4px;border:1px solid var(--border-gold);">
              ⚔️ 攻 ${g.atk} ／ ❤️ 血 ${g.hp}
            </div>
          </div>
          <div style="font-size:0.8rem;color:var(--gold-primary);margin-bottom:0.35rem;">
            ⏱️ 發動時機：<b>${g.timing}</b>
          </div>
          <div style="font-size:0.88rem;color:var(--text-main);white-space:pre-line;">${g.note}</div>
        </div>
      `;
      })
      .join("");
  };

  // 57題 QA 疑難解答渲染與搜尋
  function renderQAList() {
    const container = document.getElementById("qaListContainer");
    if (!container) return;
    const kw = (document.getElementById("qaSearchInput")?.value || "").trim().toLowerCase();
    const cat = document.getElementById("qaCategoryFilter")?.value || "ALL";

    const filtered = DATA.qaList.filter((item) => {
      if (cat !== "ALL" && item.cat !== cat) return false;
      if (kw && !(`${item.id} ${item.q} ${item.a} ${item.cat}`.toLowerCase().includes(kw))) return false;
      return true;
    });

    const countEl = document.getElementById("qaCountBadge");
    if (countEl) countEl.textContent = `顯示 ${filtered.length} / ${DATA.qaList.length} 題`;

    container.innerHTML = filtered
      .map(
        (item) => `
      <div class="card" style="margin-bottom:0.85rem;padding:1rem 1.2rem;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;margin-bottom:0.45rem;">
          <div style="font-weight:700;color:var(--gold-bright);font-size:1rem;">
            <span class="badge badge-solo" style="margin-right:0.45rem;">Q${item.id}</span>
            <span class="badge badge-wei" style="margin-right:0.45rem;">${item.cat}</span>
            ${item.q}
          </div>
        </div>
        <div style="color:var(--text-main);font-size:0.92rem;white-space:pre-line;padding-left:0.5rem;border-left:3px solid var(--gold-dim);">
          ${item.a}
        </div>
        ${
          item.img
            ? `<div style="display:flex;gap:0.75rem;flex-wrap:wrap;margin-top:0.75rem;">
                <img src="${item.img}" alt="Q${item.id}圖示" style="max-height:180px;border-radius:6px;border:1px solid var(--border-gold);cursor:pointer;" data-lightbox="${item.img}" data-caption="Q${item.id} 官方補充圖示">
                ${
                  item.img2
                    ? `<img src="${item.img2}" alt="Q${item.id}圖示2" style="max-height:180px;border-radius:6px;border:1px solid var(--border-gold);cursor:pointer;" data-lightbox="${item.img2}" data-caption="Q${item.id} 官方補充圖示 2">`
                    : ""
                }
                ${
                  item.img3
                    ? `<img src="${item.img3}" alt="Q${item.id}圖示3" style="max-height:180px;border-radius:6px;border:1px solid var(--border-gold);cursor:pointer;" data-lightbox="${item.img3}" data-caption="Q${item.id} 官方補充圖示 3">`
                    : ""
                }
              </div>`
            : ""
        }
      </div>
    `
      )
      .join("");
  };

  // 12 結局快速篩選與閱讀器
  function renderEndingsSection() {
    const winnerFilter = document.getElementById("endingWinnerFilter")?.value || "ALL";
    const container = document.getElementById("endingsContainer");
    if (!container) return;

    const filtered = DATA.endings.filter(
      (e) => winnerFilter === "ALL" || e.winner === winnerFilter
    );

    container.innerHTML = filtered
      .map(
        (e) => `
      <details class="custom-details" ${filtered.length <= 3 ? "open" : ""}>
        <summary>
          <div>
            <span class="badge badge-solo" style="margin-right:0.5rem;">結局 ${e.id}</span>
            <span>${e.title}</span>
            <span class="badge badge-shu" style="margin-left:0.5rem;">${e.tag}</span>
          </div>
        </summary>
        <div class="details-body">
          <div style="margin:0.65rem 0;padding:0.5rem 0.8rem;background:rgba(212,175,106,0.1);border-radius:4px;font-size:0.86rem;color:var(--gold-bright);">
            🎯 <b>觸發條件：</b>${e.condition}
          </div>
          <div class="script-box" style="white-space:pre-line;font-family:var(--font-serif);font-size:1.02rem;line-height:1.9;">${e.content}</div>
        </div>
      </details>
    `
      )
      .join("");
  };

  // 物料圖鑑渲染
  function renderMaterialsGallery() {
    const grid = document.getElementById("materialsGalleryGrid");
    if (!grid) return;
    grid.innerHTML = DATA.materials
      .map(
        (m) => `
      <div class="img-card" data-lightbox="${m.img}" data-caption="${m.title}">
        <img src="${m.img}" alt="${m.title}" loading="lazy">
        <div class="img-card-caption">${m.title}</div>
      </div>
    `
      )
      .join("");
  }

  // 角色覺醒速查面板渲染
  function renderAwakeningCards() {
    const container = document.getElementById("awakeningReferenceContainer");
    if (!container) return;
    container.innerHTML = DATA.characters
      .map(
        (c) => `
      <div class="card gold-border">
        <div class="card-title">
          <span>🔥 ${c.name}（${c.courtesy}）— 覺醒分支與台詞</span>
          <span class="badge ${c.surfaceFaction === "蜀漢" ? "badge-shu" : "badge-wei"}">抽：${c.generalPool}</span>
        </div>
        ${c.awakenings
          .map(
            (aw) => `
          <div style="background:rgba(0,0,0,0.35);border:1px solid var(--border-subtle);border-radius:6px;padding:0.85rem;margin-bottom:0.65rem;">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.4rem;">
              <span class="badge badge-solo">志向陣營：${aw.faction}</span>
              <span style="color:var(--gold-bright);font-weight:700;">覺醒技能：【${aw.skillName}】</span>
            </div>
            <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.35rem;">⏱️ 發動時機：${aw.timing}</div>
            <div class="warn-line" style="font-size:0.88rem;white-space:pre-line;margin-bottom:0.5rem;">📌 規則與注意事項：${aw.effect}</div>
            <div class="script-box" style="margin:0;padding:0.65rem 0.9rem;background:#1a1512;">
              <div class="dm-line" style="white-space:pre-line;">🎙️ 覺醒台詞：\n${aw.line}</div>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `
      )
      .join("");
  }

  // 燈箱預覽
  function openLightbox(src, caption) {
    const overlay = document.getElementById("lightboxOverlay");
    const img = document.getElementById("lightboxImg");
    const cap = document.getElementById("lightboxCaption");
    if (!overlay || !img) return;
    img.src = src;
    if (cap) cap.textContent = caption || "";
    overlay.classList.add("active");
  };

  function closeLightbox() {
    const overlay = document.getElementById("lightboxOverlay");
    if (overlay) overlay.classList.remove("active");
  };

  // ==================== 官方 10.27 選角四問互動排雷器 ＆ DM 實用功能 ====================
  const selectedCastingTags = new Set();

  function toggleCastingTag(tagId) {
    if (selectedCastingTags.has(tagId)) {
      selectedCastingTags.delete(tagId);
    } else {
      selectedCastingTags.add(tagId);
    }
    renderCastingAssistant();
  };

  function renderCastingAssistant() {
    const container = document.getElementById("castingAssistantContainer");
    if (!container || !DATA.castingGuide) return;

    const guide = DATA.castingGuide;
    const questions = guide.questions || [];
    const chars = guide.characters || [];

    // 1. 標籤選擇列
    const tagsHtml = questions
      .map((q) => {
        const isActive = selectedCastingTags.has(q.id);
        return `<button class="casting-tag-btn ${isActive ? "active" : ""}" onclick="toggleCastingTag('${q.id}')">${isActive ? "✓ " : "+ "}${q.text}</button>`;
      })
      .join("");

    // 2. 角色匹配卡片
    const cardsHtml = chars
      .map((c) => {
        // 計算匹配度與警示
        let isRec = false;
        let isWarn = false;
        let dynamicRec = c.recommendation;
        let dynamicWarn = c.warnings;

        if (selectedCastingTags.has("simayi_like")) {
          if (c.id === "zhonghui" || c.id === "xiahouhe") {
            isRec = true;
            dynamicRec = "🌟【絕佳契合】玩家喜歡司馬懿，扮演曹魏核心權謀位代入感極佳！";
          }
          if (c.id === "dengai") {
            isWarn = true;
            dynamicWarn = "🚫【排雷警告】鄧艾劇本中極具對抗性，司馬懿狂粉拿到容易產生角色認知衝突！";
          }
        }

        if (selectedCastingTags.has("simayi_dislike")) {
          if (c.id === "dengai") {
            isRec = true;
            dynamicRec = "🌟【絕佳契合】玩家反感司馬家，扮演被猜忌打壓的名將鄧艾共情極深！";
          }
          if (c.id === "zhonghui" || c.id === "xiahouhe") {
            isWarn = true;
            dynamicWarn = "⚠️【避雷警告】討厭司馬懿者拿到魏國權謀角色容易出戲！";
          }
        }

        if (selectedCastingTags.has("love_dislike")) {
          if (c.id === "jiangshu") {
            isWarn = true;
            dynamicWarn = "🚨【最高級別雷區·嚴禁分配】蔣舒為深情戀愛腦劇本，討厭戀愛腦者拿到必極度坐牢，全車體驗翻車！";
          }
          if (c.id === "zhaotong" || c.id === "zhugezhan") {
            isRec = true;
          }
        }

        if (selectedCastingTags.has("role_martial")) {
          if (c.id === "zhaotong" || c.id === "zhugezhan" || c.id === "dengai") {
            isRec = true;
            dynamicRec = "⚔️【武鬥推薦】喜歡正面剛槍、衝鋒破陣，戰鬥檢定收益極高！";
          }
        }

        if (selectedCastingTags.has("role_mind")) {
          if (c.id === "zhonghui" || c.id === "xiahouhe") {
            isRec = true;
            dynamicRec = "🧠【文臣心計】隱忍佈局、調配兵種、大機制專屬博弈！";
          }
        }

        if (selectedCastingTags.has("is_beginner")) {
          if (c.id === "zhaotong") {
            isRec = true;
            dynamicRec = "🔰【純新手首選】技能剛烈直接，容錯率高，無複雜負擔！";
          }
          if (c.id === "zhonghui") {
            isWarn = true;
            dynamicWarn = "⚠️【老手位】鍾會博弈維度極高，純新手容易駕馭不住野心節奏。";
          }
        }

        const factionClass = c.faction === "魏" ? "wei" : "shu";
        const cardClass = isWarn ? "warned" : isRec ? "recommended" : "";

        return `
          <div class="casting-char-card ${cardClass}">
            <div class="casting-char-header">
              <img class="casting-char-avatar" src="${c.avatar}" alt="${c.name}" />
              <div style="flex:1;">
                <div style="display:flex;align-items:center;">
                  <span class="casting-char-name">${c.name}</span>
                  <span class="casting-badge-faction ${factionClass}">${c.faction}</span>
                  ${isRec ? '<span style="margin-left:auto;font-size:0.75rem;color:#48bb78;font-weight:700;">★推薦匹配</span>' : ""}
                  ${isWarn ? '<span style="margin-left:auto;font-size:0.75rem;color:#fc8181;font-weight:700;">⚠️注意避雷</span>' : ""}
                </div>
                <div style="font-size:0.72rem;color:var(--text-muted);margin-top:2px;">
                  ${(c.tags || []).map((t) => `#${t}`).join(" ")}
                </div>
              </div>
            </div>
            <div style="font-size:0.78rem;color:var(--text-main);line-height:1.4;margin-bottom:0.35rem;">
              ${c.desc}
            </div>
            <div class="casting-rec-box">
              ${dynamicRec}
            </div>
            <div class="casting-warn-box">
              ${dynamicWarn}
            </div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="casting-assistant-wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;">
          <h4 style="color:var(--gold-bright);margin:0;font-size:0.95rem;">⚡ 官方 10.27 選角四問互動排雷器（點擊玩家特質即時篩選）</h4>
          <span style="font-size:0.75rem;color:var(--text-muted);">已選 ${selectedCastingTags.size} 個偏好條件</span>
        </div>
        <div class="casting-tags-bar">${tagsHtml}</div>
        <div class="casting-results-grid">${cardsHtml}</div>
        <div style="margin-top:0.85rem;padding-top:0.65rem;border-top:1px solid var(--border-subtle);font-size:0.78rem;color:var(--text-muted);display:flex;flex-wrap:wrap;gap:1rem;">
          <div><b>🪑 前三幕座次：</b>${guide.seatingRules.acts1to3}</div>
          <div><b>🔄 第四幕調換：</b><b style="color:var(--gold-bright);">${guide.seatingRules.act4}</b></div>
        </div>
      </div>
    `;
  };

  // ==================== 帶本控時指南彈窗 ====================
  function togglePacingModal(forceOpen) {
    const overlay = document.getElementById("pacingModalOverlay");
    if (!overlay) return;
    if (typeof forceOpen === "boolean") {
      overlay.classList.toggle("active", forceOpen);
    } else {
      overlay.classList.toggle("active");
    }
    if (overlay.classList.contains("active")) {
      renderPacingTable();
    }
  };

  function renderPacingTable() {
    const tbody = document.getElementById("pacingTableBody");
    if (!tbody || !DATA.pacingSchedule) return;

    tbody.innerHTML = DATA.pacingSchedule.stages
      .map(
        (st) => `
      <tr>
        <td style="font-weight:700;color:var(--gold-bright);">${st.act}</td>
        <td style="font-weight:700;color:#fff;">${st.duration}</td>
        <td style="color:var(--text-main);font-size:0.8rem;">${st.tips}</td>
      </tr>
    `
      )
      .join("");
  };

  // ==================== 第一幕長牌「放胡 0 分」一鍵按鈕 ====================
  function quickZeroAct1(charId) {
    if (!wbState || !wbState.act1Scores) return;
    if (!wbState.act1Scores[charId]) wbState.act1Scores[charId] = [0, 0, 0];
    const charName = DATA.characters.find((c) => c.id === charId)?.name || charId;

    const roundNum = prompt(
      `將【${charName}】第幾輪得分設為 0 分（放胡者本輪記 0 分）？\n請輸入 1、2 或 3：`,
      "1"
    );
    const rIdx = parseInt(roundNum, 10) - 1;
    if (rIdx >= 0 && rIdx <= 2) {
      wbState.act1Scores[charId][rIdx] = 0;
      const targetInput = document.querySelector(
        `input[oninput*="updateAct1Score('${charId}',${rIdx}"]`
      );
      if (targetInput) targetInput.value = 0;
      saveWhiteboardState();
      calculateAct1Results();
      alert(`已將【${charName}】第 ${roundNum} 輪設為 0 分（放胡）！`);
    }
  }

  // ==================== 玩家手機雲端同步 ＆ QR Code 分享彈窗 ====================
  let qrLibLoadingPromise = null;
  function ensureQrGeneratorLib() {
    if (typeof window.qrcode === "function") return Promise.resolve(window.qrcode);
    if (qrLibLoadingPromise) return qrLibLoadingPromise;
    qrLibLoadingPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";
      s.async = true;
      s.onload = () => resolve(typeof window.qrcode === "function" ? window.qrcode : null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
    return qrLibLoadingPromise;
  }

  function renderShareQrCode(url) {
    const box = document.getElementById("shareQrBox");
    if (!box) return;
    if (!url) {
      box.innerHTML = `<div style="color:#444;font-size:0.75rem;text-align:center;line-height:1.45;padding:0.4rem;">請先在上方貼上<br/><b>GitHub Pages 網址</b><br/>即可產生手機 QR Code</div>`;
      return;
    }

    ensureQrGeneratorLib().then((qrFn) => {
      if (qrFn) {
        try {
          const qr = qrFn(0, "M");
          qr.addData(url);
          qr.make();
          box.innerHTML = qr.createSvgTag({ scalable: true, margin: 1 });
          return;
        } catch (e) {}
      }
      box.innerHTML = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&data=${encodeURIComponent(
        url
      )}" alt="玩家計分板 QR Code" />`;
    });
  }

  function updateShareModalUI() {
    const cloud = window.QiShanCloudSync;
    if (!cloud) return;

    const bigCode = document.getElementById("shareRoomCodeBig");
    if (bigCode) bigCode.textContent = cloud.roomCode || "----";

    const isLocalFile = window.location.protocol === "file:";
    const localHint = document.getElementById("localBaseUrlHint");
    if (localHint) {
      localHint.style.display = isLocalFile ? "block" : "none";
      const baseInput = document.getElementById("publicBaseUrlInput");
      if (baseInput && !baseInput.value) {
        baseInput.value = cloud.getSavedPublicBaseUrl();
      }
    }

    const shareUrl = cloud.getShareUrl();
    const urlInput = document.getElementById("shareUrlInput");
    if (urlInput) {
      urlInput.value =
        shareUrl ||
        `scoreboard.html?room=${cloud.roomCode || ""}`;
    }

    renderShareQrCode(shareUrl);
  }

  function toggleShareModal(forceOpen) {
    const overlay = document.getElementById("shareModalOverlay");
    if (!overlay) return;
    if (typeof forceOpen === "boolean") {
      overlay.classList.toggle("active", forceOpen);
    } else {
      overlay.classList.toggle("active");
    }
    if (overlay.classList.contains("active")) {
      updateShareModalUI();
      if (window.QiShanCloudSync) {
        wbState.storyStep = currentStoryStep;
        window.QiShanCloudSync.publishState(wbState, true);
      }
    }
  }

  function forcePushCloudState() {
    if (!window.QiShanCloudSync) return;
    wbState.storyStep = currentStoryStep;
    window.QiShanCloudSync.publishState(wbState, true);
    window.QiShanCloudSync.publishEvent({
      type: "SWITCH_VIEW",
      mode: wbState.playerViewMode || "act1"
    });
    const statusText = document.getElementById("shareCloudStatusText");
    if (statusText) {
      const prev = statusText.textContent;
      statusText.textContent = "✅ 已立即將最新畫面與分數推送給所有連線玩家！";
      setTimeout(() => {
        if (statusText.textContent.startsWith("✅")) statusText.textContent = prev;
      }, 2200);
    }
  }

  function regenerateCloudRoom() {
    if (!window.QiShanCloudSync) return;
    window.QiShanCloudSync.regenerateRoomCode().then(() => {
      updateShareModalUI();
    });
  }

  function applyCustomRoomCode() {
    const input = document.getElementById("customRoomInput");
    if (!input || !window.QiShanCloudSync) return;
    const val = input.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (val.length < 3) {
      alert("請輸入至少 3 碼英數字作為房間碼（例如：8888 或 QS01）");
      return;
    }
    input.value = "";
    window.QiShanCloudSync.connect({ role: "dm", roomCode: val, brokerIdx: 0 }).then(() => {
      updateShareModalUI();
    });
  }

  function savePublicBaseUrlFromUI() {
    const input = document.getElementById("publicBaseUrlInput");
    if (!input || !window.QiShanCloudSync) return;
    const val = input.value.trim();
    if (val && !/^https?:\/\//i.test(val)) {
      alert("請輸入完整的 https:// 網址（例如 https://你的帳號.github.io/QiShan2）");
      return;
    }
    window.QiShanCloudSync.savePublicBaseUrl(val);
    updateShareModalUI();
  }

  function copyShareUrl() {
    const urlInput = document.getElementById("shareUrlInput");
    if (!urlInput || !urlInput.value) return;
    const text = urlInput.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => alert(`已複製玩家計分板連結！\n${text}`),
        () => {
          urlInput.select();
          document.execCommand("copy");
          alert(`已複製玩家計分板連結！\n${text}`);
        }
      );
    } else {
      urlInput.select();
      document.execCommand("copy");
      alert(`已複製玩家計分板連結！\n${text}`);
    }
  }

  // 鍵盤 ESC 快捷鍵關閉彈窗與燈箱
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const sOverlay = document.getElementById("shareModalOverlay");
      const pOverlay = document.getElementById("pacingModalOverlay");
      if (sOverlay && sOverlay.classList.contains("active")) {
        toggleShareModal(false);
      } else if (pOverlay && pOverlay.classList.contains("active")) {
        togglePacingModal(false);
      } else {
        closeLightbox();
      }
    }
  });


  // 將核心帶本與控場函數導出至全局 window，供 HTML 內聯 onclick 調用
  Object.assign(window, {
    openPlayerScoreboard,
    broadcastPlayerViewMode,
    selectAndPlayBgm,
    toggleBgmPlay,
    restartBgm,
    toggleBgmLoop,
    seekBgm,
    setBgmVolume,
    switchTab,
    setBgmIndicator,
    toggleSidebar,
    toggleWhiteboard,
    setWhiteboardSize,
    filterWhiteboardChar,
    renderWhiteboard,
    adjustCharStat,
    setCharStat,
    toggleAwaken,
    addWoodenOxToken,
    selectGeneralSlot,
    setRegionOwner,
    resetWhiteboard,
    updateTieBreakerOrder,
    updateAct1Score,
    calculateAct1Results,
    applyAct1RepToWhiteboard,
    calcAct2Settlement,
    applyAct2RepToWhiteboard,
    initStoryMap,
    goToStoryStep,
    nextStoryStep,
    toggleTimerWidget,
    startHourglass,
    pauseHourglass,
    resetHourglass,
    overtimeBuyMinute,
    toggleDiceWidget,
    rollZeroOneTwoDice,
    renderGeneralsList,
    renderQAList,
    renderEndingsSection,
    openLightbox,
    closeLightbox,
    toggleCastingTag,
    renderCastingAssistant,
    togglePacingModal,
    renderPacingTable,
    quickZeroAct1,
    toggleShareModal,
    forcePushCloudState,
    regenerateCloudRoom,
    applyCustomRoomCode,
    savePublicBaseUrlFromUI,
    copyShareUrl
  });

  // DOM 載入完成初始化
  document.addEventListener("DOMContentLoaded", () => {
    initNavigation();
    initCrossWindowSync();
    initWhiteboardResizer();
    renderWhiteboard();
    calculateAct1Results();
    if (window.initStoryMap) window.initStoryMap();
    if (typeof renderAwakeningCards === "function") renderAwakeningCards();
    if (window.renderGeneralsList) window.renderGeneralsList();
    if (window.renderQAList) window.renderQAList();
    if (window.renderCastingAssistant) window.renderCastingAssistant();
    if (window.renderPacingTable) window.renderPacingTable();
    if (window.renderEndingsSection) window.renderEndingsSection();
    if (typeof renderMaterialsGallery === "function") renderMaterialsGallery();
  });
})();
