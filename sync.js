// 《祁山 II：孤·臣》跨裝置雲端即時同步引擎 (MQTT over WSS + 房間碼)
// 同時支援 GitHub Pages 公開網頁與本機 file:// 開啟，讓主持人電腦/平板即時同步至玩家手機
(function () {
  const ROOM_STORAGE_KEY = "qishan2_cloud_room_code_v1";
  const PUBLIC_BASE_URL_KEY = "qishan2_public_base_url_v1";
  const DEFAULT_PUBLIC_BASE_URL = "https://chappelletai0309-ai.github.io/QiShan2";
  const TOPIC_PREFIX = "qishan2_guchen_live/v1";

  const BROKERS = [
    { name: "EMQX", url: "wss://broker.emqx.io:8084/mqtt" },
    { name: "HiveMQ", url: "wss://broker.hivemq.com:8884/mqtt" }
  ];

  const MQTT_CDN_URLS = [
    "https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js",
    "https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js"
  ];

  function generateRoomCode() {
    // 4位數字房間碼（1000~9999），方便主持人直接口頭報號與手機輸入
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  function sanitizeRoomCode(raw) {
    return String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "")
      .slice(0, 12);
  }

  function loadScriptSequential(urls, idx = 0) {
    return new Promise((resolve, reject) => {
      if (window.mqtt && typeof window.mqtt.connect === "function") {
        resolve(window.mqtt);
        return;
      }
      if (idx >= urls.length) {
        reject(new Error("無法載入雲端同步套件 (mqtt.js)"));
        return;
      }
      const s = document.createElement("script");
      s.src = urls[idx];
      s.async = true;
      s.onload = () => {
        if (window.mqtt && typeof window.mqtt.connect === "function") {
          resolve(window.mqtt);
        } else {
          loadScriptSequential(urls, idx + 1).then(resolve).catch(reject);
        }
      };
      s.onerror = () => {
        loadScriptSequential(urls, idx + 1).then(resolve).catch(reject);
      };
      document.head.appendChild(s);
    });
  }

  class QiShanCloudSync {
    constructor() {
      this.role = "player"; // "dm" | "player"
      this.roomCode = "";
      this.brokerIdx = 0;
      this.client = null;
      this.clientId = "qs2_" + Math.random().toString(36).slice(2, 10);
      this.status = "idle"; // idle | connecting | connected | error | offline
      this.lastSyncTs = 0;
      this.callbacks = {
        onStatus: null,
        onState: null,
        onEvent: null,
        onPlayerRequestSync: null
      };
      this.pendingStatePayload = null;
      this.fallbackTimer = null;
      this.publishThrottleTimer = null;
      this.latestQueuedState = null;
    }

    getSavedRoomCode() {
      try {
        return sanitizeRoomCode(localStorage.getItem(ROOM_STORAGE_KEY) || "");
      } catch (e) {
        return "";
      }
    }

    saveRoomCode(code) {
      const clean = sanitizeRoomCode(code);
      if (!clean) return "";
      try {
        localStorage.setItem(ROOM_STORAGE_KEY, clean);
      } catch (e) {}
      return clean;
    }

    getSavedPublicBaseUrl() {
      try {
        const saved = (localStorage.getItem(PUBLIC_BASE_URL_KEY) || "").trim();
        return saved || DEFAULT_PUBLIC_BASE_URL;
      } catch (e) {
        return DEFAULT_PUBLIC_BASE_URL;
      }
    }

    savePublicBaseUrl(url) {
      const clean = String(url || "").trim().replace(/\/+$/, "");
      try {
        localStorage.setItem(PUBLIC_BASE_URL_KEY, clean);
      } catch (e) {}
      return clean;
    }

    getRoomCodeFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search);
        return sanitizeRoomCode(params.get("room") || "");
      } catch (e) {
        return "";
      }
    }

    getBrokerIdxFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search);
        const b = parseInt(params.get("b"), 10);
        return b >= 0 && b < BROKERS.length ? b : 0;
      } catch (e) {
        return 0;
      }
    }

    getShareUrl() {
      let base = "";
      if (window.location.protocol === "http:" || window.location.protocol === "https:") {
        const path = window.location.pathname;
        const dir = path.endsWith("/") ? path : path.substring(0, path.lastIndexOf("/") + 1);
        base = window.location.origin + dir;
      } else {
        const saved = this.getSavedPublicBaseUrl();
        if (saved) {
          base = saved.endsWith("scoreboard.html")
            ? saved.replace(/scoreboard\.html$/, "")
            : saved + "/";
        }
      }
      if (!base) return "";
      const bQuery = this.brokerIdx > 0 ? `&b=${this.brokerIdx}` : "";
      return `${base}scoreboard.html?room=${encodeURIComponent(this.roomCode)}${bQuery}`;
    }

    setStatus(status, detail) {
      this.status = status;
      if (typeof this.callbacks.onStatus === "function") {
        this.callbacks.onStatus({
          status,
          detail: detail || "",
          roomCode: this.roomCode,
          brokerName: BROKERS[this.brokerIdx]?.name || "",
          lastSyncTs: this.lastSyncTs
        });
      }
    }

    disconnect() {
      if (this.fallbackTimer) {
        clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
      }
      if (this.client) {
        try {
          this.client.end(true);
        } catch (e) {}
        this.client = null;
      }
    }

    async connect(options = {}) {
      this.role = options.role || this.role;
      if (options.onStatus) this.callbacks.onStatus = options.onStatus;
      if (options.onState) this.callbacks.onState = options.onState;
      if (options.onEvent) this.callbacks.onEvent = options.onEvent;
      if (options.onPlayerRequestSync) this.callbacks.onPlayerRequestSync = options.onPlayerRequestSync;

      let code = sanitizeRoomCode(options.roomCode || "");
      if (!code) {
        code = this.getRoomCodeFromUrl() || this.getSavedRoomCode();
      }
      if (!code && this.role === "dm") {
        code = generateRoomCode();
      }
      if (!code) {
        this.roomCode = "";
        this.setStatus("idle", "尚未輸入房間碼");
        return;
      }

      this.roomCode = this.saveRoomCode(code);
      this.brokerIdx =
        typeof options.brokerIdx === "number"
          ? options.brokerIdx
          : this.getBrokerIdxFromUrl();

      this.disconnect();
      this.setStatus("connecting", `連線至雲端房間 ${this.roomCode}...`);

      let mqttLib;
      try {
        mqttLib = await loadScriptSequential(MQTT_CDN_URLS);
      } catch (err) {
        this.setStatus("offline", "離線模式（無法載入雲端元件，僅本機同步）");
        return;
      }

      this._openBrokerConnection(mqttLib, this.brokerIdx, false);
    }

    _openBrokerConnection(mqttLib, idx, isRetryFallback) {
      this.brokerIdx = idx;
      const broker = BROKERS[idx] || BROKERS[0];
      const stateTopic = `${TOPIC_PREFIX}/${this.roomCode}/state`;
      const eventTopic = `${TOPIC_PREFIX}/${this.roomCode}/event`;

      const client = mqttLib.connect(broker.url, {
        clientId: `${this.clientId}_${Date.now().toString(36)}`,
        clean: true,
        connectTimeout: 7000,
        reconnectPeriod: 4000,
        keepalive: 30
      });
      this.client = client;

      let connectedOnce = false;

      if (!isRetryFallback && idx + 1 < BROKERS.length) {
        this.fallbackTimer = setTimeout(() => {
          if (!connectedOnce && this.client === client) {
            try {
              client.end(true);
            } catch (e) {}
            this.setStatus("connecting", `切換備援節點 (${BROKERS[idx + 1].name})...`);
            this._openBrokerConnection(mqttLib, idx + 1, true);
          }
        }, 6500);
      }

      client.on("connect", () => {
        connectedOnce = true;
        if (this.fallbackTimer) {
          clearTimeout(this.fallbackTimer);
          this.fallbackTimer = null;
        }
        client.subscribe([stateTopic, eventTopic], { qos: 0 }, (err) => {
          if (err) {
            this.setStatus("error", "訂閱房間失敗");
            return;
          }
          this.setStatus("connected", `已連線 (${broker.name})`);

          if (this.role === "dm" && this.pendingStatePayload) {
            this._rawPublishState(this.pendingStatePayload);
          } else if (this.role === "player") {
            // 通知在線的主持人主動重發一次最新狀態（含沙漏、說書進度等）
            this.publishEvent({ type: "REQUEST_SYNC" });
          }
        });
      });

      client.on("reconnect", () => {
        if (this.client === client) {
          this.setStatus("connecting", "重新連線中...");
        }
      });

      client.on("offline", () => {
        if (this.client === client && connectedOnce) {
          this.setStatus("connecting", "網路暫離，嘗試重連...");
        }
      });

      client.on("error", () => {
        if (this.client === client && connectedOnce) {
          this.setStatus("error", "連線異常，自動重試中");
        }
      });

      client.on("message", (topic, message) => {
        if (this.client !== client) return;
        let data;
        try {
          data = JSON.parse(message.toString("utf8"));
        } catch (e) {
          return;
        }
        if (!data || data.senderId === this.clientId) return;

        this.lastSyncTs = Date.now();
        if (topic === stateTopic) {
          if (typeof this.callbacks.onState === "function" && data.state) {
            this.callbacks.onState(data.state, data);
          }
          this.setStatus("connected", `已同步 (${broker.name})`);
        } else if (topic === eventTopic) {
          if (data.type === "REQUEST_SYNC") {
            if (this.role === "dm" && typeof this.callbacks.onPlayerRequestSync === "function") {
              this.callbacks.onPlayerRequestSync();
            }
            return;
          }
          if (typeof this.callbacks.onEvent === "function") {
            this.callbacks.onEvent(data);
          }
        }
      });
    }

    _rawPublishState(stateObj) {
      if (!this.client || !this.client.connected || !this.roomCode) return;
      const stateTopic = `${TOPIC_PREFIX}/${this.roomCode}/state`;
      const payload = JSON.stringify({
        senderId: this.clientId,
        ts: Date.now(),
        state: stateObj
      });
      try {
        this.client.publish(stateTopic, payload, { qos: 0, retain: true });
        this.lastSyncTs = Date.now();
      } catch (e) {}
    }

    publishState(stateObj, immediate = false) {
      if (!stateObj) return;
      this.pendingStatePayload = stateObj;
      if (!this.client || !this.client.connected || !this.roomCode) return;

      if (immediate) {
        if (this.publishThrottleTimer) {
          clearTimeout(this.publishThrottleTimer);
          this.publishThrottleTimer = null;
        }
        this._rawPublishState(stateObj);
        return;
      }

      // 節流 180ms，避免連續快速點擊 +1/-1 造成過多封包
      this.latestQueuedState = stateObj;
      if (!this.publishThrottleTimer) {
        this.publishThrottleTimer = setTimeout(() => {
          this.publishThrottleTimer = null;
          if (this.latestQueuedState) {
            this._rawPublishState(this.latestQueuedState);
            this.latestQueuedState = null;
          }
        }, 180);
      }
    }

    publishEvent(eventPayload) {
      if (!this.client || !this.client.connected || !this.roomCode || !eventPayload) return;
      const eventTopic = `${TOPIC_PREFIX}/${this.roomCode}/event`;
      const payload = JSON.stringify({
        ...eventPayload,
        senderId: this.clientId,
        ts: Date.now()
      });
      try {
        this.client.publish(eventTopic, payload, { qos: 0, retain: false });
      } catch (e) {}
    }

    regenerateRoomCode() {
      const nextCode = generateRoomCode();
      return this.connect({ roomCode: nextCode, role: this.role, brokerIdx: 0 }).then(() => nextCode);
    }
  }

  window.QiShanCloudSync = new QiShanCloudSync();
  window.generateQiShanRoomCode = generateRoomCode;
})();
