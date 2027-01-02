/* Extension Hub client 2.2.0. Built from client/ of F1x-hub/ExtensionHub; do not edit. */
"use strict";
var ExtensionHubClient = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/index.ts
  var index_exports = {};
  __export(index_exports, {
    HUB_CLIENT_VERSION: () => HUB_CLIENT_VERSION,
    HUB_STATE_KEY: () => HUB_STATE_KEY,
    compareVersions: () => compareVersions2,
    createHubClient: () => createHubClient,
    pageBusyReasons: () => pageBusyReasons,
    readHubState: () => readHubState,
    reportBusyReasons: () => reportBusyReasons,
    sendHubCommand: () => sendHubCommand,
    watchHubState: () => watchHubState
  });

  // src/bridge.ts
  var PROTOCOL_VERSION = 2;
  var CALL_TIMEOUT_MS = 2e4;
  var HubError = class extends Error {
    /** A hub error code, or HUB_MISSING, HUB_FORBIDDEN, HUB_FAILING, HUB_OUTDATED. */
    code;
    /** Set when there was no answer of protocol v2 at all. */
    unreachable;
    constructor(code, message, unreachable2 = null) {
      super(message);
      this.name = "HubError";
      this.code = code;
      this.unreachable = unreachable2;
    }
  };
  var UNREACHABLE_CODES = {
    missing: "HUB_MISSING",
    forbidden: "HUB_FORBIDDEN",
    failing: "HUB_FAILING",
    outdated: "HUB_OUTDATED"
  };
  function unreachable(kind, message) {
    return new HubError(UNREACHABLE_CODES[kind], message, kind);
  }
  function classifyTransportError(message) {
    if (/host not found/i.test(message)) return "missing";
    if (/forbidden/i.test(message)) return "forbidden";
    return "failing";
  }
  function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function createBridge(platform, hostName, productId) {
    return {
      async call(action, fields = {}) {
        const requestId = platform.uuid();
        const request = { ...fields, protocolVersion: PROTOCOL_VERSION, productId, requestId, action };
        let answer;
        const answered = new AbortController();
        try {
          const timeout = platform.sleep(CALL_TIMEOUT_MS, answered.signal).then(() => {
            throw new HubError("HUB_FAILING", "Extension Hub did not answer in 20 seconds.", "failing");
          });
          const sent = Promise.resolve().then(() => platform.sendNativeMessage(hostName, request));
          sent.catch(() => void 0);
          timeout.catch(() => void 0);
          answer = await Promise.race([sent, timeout]);
        } catch (error) {
          if (error instanceof HubError) throw error;
          const message = error instanceof Error ? error.message : String(error);
          throw unreachable(classifyTransportError(message), message);
        } finally {
          answered.abort();
        }
        if (!isObject(answer)) throw unreachable("failing", "Extension Hub answered something that is not an object.");
        if (answer.protocolVersion !== PROTOCOL_VERSION || typeof answer.ok !== "boolean")
          throw unreachable("outdated", "Extension Hub is older than this extension needs.");
        if (answer.productId !== productId || answer.requestId !== void 0 && answer.requestId !== requestId)
          throw unreachable("failing", "Extension Hub answered another request.");
        if (answer.ok) return answer;
        const code = typeof answer.errorCode === "string" && answer.errorCode ? answer.errorCode : "HOST_REQUEST_FAILED";
        throw new HubError(code, typeof answer.error === "string" ? answer.error : code);
      }
    };
  }
  async function readProof(platform, fileName) {
    if (typeof fileName !== "string" || !/^hub-proof-[0-9a-f]{16}\.json$/.test(fileName)) return null;
    const text2 = await platform.readExtensionFile(fileName);
    if (text2 === null) return null;
    try {
      const parsed = JSON.parse(text2);
      return isObject(parsed) && typeof parsed.nonce === "string" && parsed.nonce ? parsed.nonce : null;
    } catch {
      return null;
    }
  }

  // src/platform.ts
  function chromeApi() {
    const api = globalThis.chrome;
    if (!api?.runtime?.id) throw new Error("The extension API is not available here.");
    return api;
  }
  function isOwnPage(api, sender) {
    const origin = `chrome-extension://${api.runtime.id}`;
    if (sender.id !== api.runtime.id) return false;
    if (sender.origin !== void 0) return sender.origin === origin;
    return typeof sender.url === "string" && sender.url.startsWith(`${origin}/`);
  }
  function chromePlatform() {
    const api = chromeApi();
    return {
      sendNativeMessage: (host, message) => api.runtime.sendNativeMessage(host, message),
      storageGet: (keys) => api.storage.local.get(keys),
      storageSet: (items) => api.storage.local.set(items),
      alarmGet: (name) => api.alarms.get(name),
      alarmCreate: async (name, info) => {
        await api.alarms.create(name, info);
      },
      alarmClear: async (name) => {
        await api.alarms.clear(name);
      },
      onAlarm: (listener) => api.alarms.onAlarm.addListener((alarm) => listener(alarm.name)),
      onStartup: (listener) => api.runtime.onStartup.addListener(listener),
      onInstalled: (listener) => api.runtime.onInstalled.addListener(() => listener()),
      onMessage: (listener) => api.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!isOwnPage(api, sender)) return void 0;
        const answer = listener(message);
        if (!answer) return void 0;
        answer.then(sendResponse, () => sendResponse(void 0));
        return true;
      }),
      manifestVersion: () => api.runtime.getManifest().version,
      readExtensionFile: async (name) => {
        try {
          const response = await fetch(api.runtime.getURL(name), { cache: "no-store" });
          return response.ok ? await response.text() : null;
        } catch {
          return null;
        }
      },
      reload: () => api.runtime.reload(),
      fetchJson: async (url) => {
        const response = await fetch(url, { cache: "no-store", credentials: "omit" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      },
      now: () => Date.now(),
      random: () => Math.random(),
      uuid: () => crypto.randomUUID(),
      sleep: (milliseconds, cancel) => new Promise((resolve) => {
        const timer = setTimeout(resolve, milliseconds);
        cancel?.addEventListener("abort", () => clearTimeout(timer), { once: true });
      })
    };
  }

  // src/store.ts
  var STATE_KEY = "extensionHub.state";
  var SETTINGS_KEY = "extensionHub.settings";
  var INTERNAL_KEY = "extensionHub.internal";
  var LOG_KEY = "extensionHub.log";
  var LOG_LIMIT = 200;
  var COMPONENT_ID = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
  function emptyState(productId, clientVersion, runningVersion, enabled) {
    return {
      schema: 1,
      productId,
      clientVersion,
      runningVersion,
      enabled,
      autoUpdate: true,
      hub: { status: "unknown", version: null, latestVersion: null, updateAvailable: false, requiredVersion: null, feedError: null, update: null },
      connected: false,
      bindingVerified: false,
      folderMismatch: false,
      installedVersion: null,
      diskVersion: null,
      latestVersion: null,
      updateAvailable: false,
      skippedVersion: null,
      notes: null,
      publishedAt: null,
      size: null,
      feedStale: false,
      feedError: null,
      checkedAt: null,
      operation: null,
      components: {},
      phase: "idle",
      waitingFor: [],
      lastUpdate: null,
      releaseWithoutHub: null,
      error: null,
      updatedAt: 0
    };
  }
  function emptyInternal() {
    return {
      lastRunVersion: null,
      checkTriedAt: null,
      retryStep: 0,
      folderProven: false,
      proofTriedAt: null,
      reload: null,
      waiting: null,
      failure: null,
      failedOperationId: null,
      componentFailures: {},
      componentFailedOperations: {},
      hubUpdateTriedAt: null,
      releaseAskedAt: null
    };
  }
  function isObject2(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function componentMap(value, keep) {
    const result = {};
    if (!isObject2(value)) return result;
    for (const [id, entry] of Object.entries(value)) if (COMPONENT_ID.test(id) && keep(entry)) result[id] = entry;
    return result;
  }
  var isFailureCount = (value) => isObject2(value) && typeof value.version === "string" && typeof value.count === "number" && typeof value.at === "number";
  async function loadMemory(platform, productId, clientVersion, enabled) {
    const stored = await platform.storageGet([STATE_KEY, SETTINGS_KEY, INTERNAL_KEY, LOG_KEY]);
    const fresh = emptyState(productId, clientVersion, platform.manifestVersion(), enabled);
    const previous = stored[STATE_KEY];
    const state = isObject2(previous) && previous.schema === 1 && previous.productId === productId ? { ...fresh, ...previous, clientVersion, runningVersion: fresh.runningVersion, enabled } : fresh;
    state.hub = { ...fresh.hub, ...isObject2(state.hub) ? state.hub : {} };
    if (!Array.isArray(state.waitingFor)) state.waitingFor = [];
    const settings = { autoUpdate: true, componentAutoUpdate: {}, unsent: [] };
    const storedSettings = stored[SETTINGS_KEY];
    if (isObject2(storedSettings) && typeof storedSettings.autoUpdate === "boolean") settings.autoUpdate = storedSettings.autoUpdate;
    if (isObject2(storedSettings))
      settings.componentAutoUpdate = componentMap(storedSettings.componentAutoUpdate, (entry) => typeof entry === "boolean");
    if (isObject2(storedSettings) && Array.isArray(storedSettings.unsent))
      settings.unsent = storedSettings.unsent.filter((entry) => typeof entry === "string");
    state.autoUpdate = settings.autoUpdate;
    state.components = componentMap(state.components, isObject2);
    for (const [id, component] of Object.entries(state.components)) {
      component.autoUpdate = settings.componentAutoUpdate[id] !== false;
      if (!Array.isArray(component.waitingFor)) component.waitingFor = [];
    }
    const storedInternal = stored[INTERNAL_KEY];
    const internal = { ...emptyInternal(), ...isObject2(storedInternal) ? storedInternal : {} };
    internal.componentFailures = componentMap(internal.componentFailures, isFailureCount);
    internal.componentFailedOperations = componentMap(
      internal.componentFailedOperations,
      (entry) => typeof entry === "string"
    );
    const storedLog = stored[LOG_KEY];
    const log = Array.isArray(storedLog) ? storedLog.filter(isObject2).slice(-LOG_LIMIT) : [];
    return { state, settings, internal, log };
  }
  async function saveMemory(platform, memory) {
    memory.state.updatedAt = platform.now();
    if (memory.log.length > LOG_LIMIT) memory.log.splice(0, memory.log.length - LOG_LIMIT);
    await platform.storageSet({
      [STATE_KEY]: memory.state,
      [SETTINGS_KEY]: memory.settings,
      [INTERNAL_KEY]: memory.internal,
      [LOG_KEY]: memory.log
    });
  }

  // src/versions.ts
  var VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;
  function isVersion(value) {
    return typeof value === "string" && VERSION.test(value);
  }
  function compareVersions(first, second) {
    const a = first.split(".").map(Number);
    const b = second.split(".").map(Number);
    for (let index = 0; index < 4; index += 1) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  }
  function sameVersion(first, second) {
    return isVersion(first) && isVersion(second) && compareVersions(first, second) === 0;
  }

  // src/client.ts
  var CLIENT_VERSION = true ? "2.2.0" : "dev";
  var MESSAGE_TYPE = "extension-hub";
  var CHECK_ALARM = "extension-hub:check";
  var RETRY_ALARM = "extension-hub:retry";
  var OPERATION_ALARM = "extension-hub:operation";
  var MINUTE = 6e4;
  var RETRY_MINUTES = [1, 2, 5, 10, 30];
  var WAIT_MINUTES = [1, 2, 5];
  var FAILURE_MINUTES = [30, 120, 360, 1440];
  var failureMinutes = (failure) => FAILURE_MINUTES[Math.min(failure.count, FAILURE_MINUTES.length) - 1] ?? 1440;
  var PROOF_RETRY_MS = 10 * MINUTE;
  var MISMATCH_RETRY_MS = 24 * 60 * MINUTE;
  var HUB_UPDATE_RETRY_MS = 6 * 60 * MINUTE;
  var RELEASE_ASK_MS = 24 * 60 * MINUTE;
  var FAST_POLL_MS = 2e3;
  var FAST_POLL_LIMIT = 150;
  var HOOK_LIMIT_MS = 1e4;
  var MAX_RELOADS = 2;
  var OPERATION_IN_FLIGHT = /* @__PURE__ */ new Set(["queued", "downloading", "replacing"]);
  var HUB_UPDATE_IN_FLIGHT = /* @__PURE__ */ new Set(["queued", "downloading", "replacing", "verifying"]);
  var COMPONENT_IN_FLIGHT = /* @__PURE__ */ new Set(["queued", "downloading", "replacing", "installing", "verifying"]);
  var TRANSIENT = /* @__PURE__ */ new Set(["UPDATE_IN_PROGRESS", "HUB_UPDATING", "PROOF_UNAVAILABLE", "FEED_UNAVAILABLE", "PRODUCT_BUSY", "CATALOG_UNAVAILABLE"]);
  var EXTENSION = "extension";
  var DONE = { ok: true };
  var refused = (code, message, reasons) => reasons ? { ok: false, code, message, reasons } : { ok: false, code, message };
  function isObject3(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  var text = (value) => typeof value === "string" && value !== "" ? value : null;
  function operationOf(value) {
    if (!isObject3(value)) return null;
    const operationId = text(value.operationId);
    const status = text(value.status);
    if (!operationId || !status) return null;
    return {
      operationId,
      status,
      version: text(value.version),
      errorCode: text(value.errorCode),
      previousVersion: text(value.previousVersion),
      canRollback: value.canRollback === true,
      rollbackVersion: text(value.rollbackVersion)
    };
  }
  function hubUpdateOf(value) {
    if (!isObject3(value)) return null;
    const operationId = text(value.operationId);
    const status = text(value.status);
    if (!operationId || !status) return null;
    return { operationId, status, version: text(value.version), errorCode: text(value.errorCode) };
  }
  var hubUpdateRuns = (update) => update !== null && HUB_UPDATE_IN_FLIGHT.has(update.status);
  var count = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  function componentOperationOf(value) {
    if (!isObject3(value)) return null;
    const operationId = text(value.operationId);
    const status = text(value.status);
    if (!operationId || !status) return null;
    return {
      operationId,
      status,
      version: text(value.version),
      errorCode: text(value.errorCode),
      install: value.install === true,
      downloadedBytes: count(value.downloadedBytes),
      totalBytes: count(value.totalBytes)
    };
  }
  function componentOf(value, autoUpdate, previous) {
    if (!isObject3(value)) return null;
    const checked = text(value.checkedAt);
    const checkedAt = checked === null ? Number.NaN : Date.parse(checked);
    const port = value.port;
    const updateAvailable = value.updateAvailable === true;
    const operation = componentOperationOf(value.operation);
    const runs = operation !== null && COMPONENT_IN_FLIGHT.has(operation.status);
    return {
      installed: value.installed === true,
      layoutValid: value.layoutValid === true,
      version: text(value.version),
      status: text(value.status) ?? "unknown",
      brokerAvailable: value.brokerAvailable === true,
      running: typeof value.running === "boolean" ? value.running : null,
      ready: value.ready === true,
      port: typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536 ? port : null,
      needsFullSetup: value.needsFullSetup === true,
      latestVersion: text(value.latestVersion),
      updateAvailable,
      requiredHubVersion: text(value.requiredHubVersion),
      catalogError: text(value.catalogError),
      checkedAt: Number.isFinite(checkedAt) ? checkedAt : null,
      autoUpdate,
      // Pages stay busy across answers; nothing waits once there is nothing to install.
      waitingFor: updateAvailable && !runs ? previous?.waitingFor ?? [] : [],
      operation
    };
  }
  var componentRuns = (state) => Object.values(state.components).some((component) => component.operation !== null && COMPONENT_IN_FLIGHT.has(component.operation.status));
  function componentById(state, id) {
    return typeof id === "string" && COMPONENT_ID.test(id) && Object.prototype.hasOwnProperty.call(state.components, id) ? state.components[id] ?? null : null;
  }
  function createClient(options) {
    if (!/^[a-z0-9-]{1,40}$/.test(options.productId)) throw new Error("createHubClient: productId is not a product id.");
    if (!/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(options.hostName)) throw new Error("createHubClient: hostName is not a native messaging host name.");
    return new Client(options);
  }
  var Client = class {
    options;
    platform;
    bridge;
    enabled;
    interval;
    memory = null;
    queue = Promise.resolve();
    wakeQueued = null;
    attached = false;
    noted = false;
    polling = false;
    /** chrome.runtime.reload() was called: this worker is about to go. */
    reloading = false;
    constructor(options) {
      this.options = options;
      this.platform = options.platform ?? chromePlatform();
      this.bridge = createBridge(this.platform, options.hostName, options.productId);
      this.enabled = options.enabled === true;
      const minutes = options.checkIntervalMinutes;
      this.interval = typeof minutes === "number" && minutes >= 1 ? minutes : 360;
    }
    // ---- public ----
    attach() {
      if (this.attached) return;
      this.attached = true;
      const quiet = (work) => {
        work.catch(() => void 0);
      };
      this.platform.onAlarm((name) => {
        if (name === CHECK_ALARM) quiet(this.pass("now"));
        else if (name === RETRY_ALARM) quiet(this.enqueue((memory) => this.retry(memory)));
        else if (name === OPERATION_ALARM) quiet(this.pass("due"));
      });
      this.platform.onStartup(() => quiet(this.wake()));
      this.platform.onInstalled(() => quiet(this.wake()));
      this.platform.onMessage((message) => isObject3(message) && message.type === MESSAGE_TYPE ? this.run(message) : void 0);
      quiet(this.wake());
    }
    wake() {
      if (this.wakeQueued) return this.wakeQueued;
      const queued = this.enqueue(async (memory) => {
        this.wakeQueued = null;
        await this.doPass(memory, "due", true);
        return snapshot(memory.state);
      });
      this.wakeQueued = queued;
      queued.catch(() => {
        if (this.wakeQueued === queued) this.wakeQueued = null;
      });
      return queued;
    }
    getState() {
      return this.enqueue(async (memory) => snapshot(memory.state));
    }
    async run(command) {
      try {
        return await this.enqueue((memory) => this.execute(memory, command));
      } catch (error) {
        const memory = await this.load();
        return { ok: false, code: "CLIENT_FAILED", message: messageOf(error), state: snapshot(memory.state) };
      }
    }
    settled() {
      const seen = this.queue;
      return seen.then(() => this.queue === seen ? void 0 : this.settled());
    }
    // ---- the queue ----
    load() {
      this.memory ??= loadMemory(this.platform, this.options.productId, CLIENT_VERSION, this.enabled);
      return this.memory;
    }
    /** Runs tasks one after another; the state is saved after each. */
    enqueue(task) {
      const run = this.queue.then(async () => {
        const memory = await this.load();
        try {
          return await task(memory);
        } finally {
          await saveMemory(this.platform, memory);
        }
      });
      this.queue = run.catch(() => void 0);
      return run;
    }
    pass(check) {
      return this.enqueue(async (memory) => {
        await this.doPass(memory, check, true);
        return snapshot(memory.state);
      });
    }
    // ---- commands from pages ----
    async execute(memory, command) {
      const { state } = memory;
      const answer = (outcome) => outcome.ok ? { ok: true, state: snapshot(state) } : { ...outcome, state: snapshot(state) };
      switch (command.command) {
        case "state":
          return answer(DONE);
        case "check": {
          const checked = await this.doPass(memory, "force", true);
          return answer(checked ?? this.hubRefusal(memory) ?? DONE);
        }
        case "update": {
          const force = command.force === true;
          const checked = await this.doPass(memory, isVersion(state.latestVersion) ? "no" : "force", false);
          if (this.reloading) return answer(DONE);
          if (state.phase === "reload_pending") return answer(await this.reload(memory, force, true));
          const hub = this.hubRefusal(memory);
          if (hub) return answer(hub);
          if (checked && !checked.ok) return answer(checked);
          return answer(await this.startUpdate(memory, force, true));
        }
        case "reload": {
          await this.doPass(memory, "no", false);
          if (this.reloading) return answer(DONE);
          return answer(await this.reload(memory, command.force === true, true));
        }
        case "updateHub": {
          const checked = await this.doPass(memory, isVersion(state.hub.latestVersion) ? "no" : "force", false);
          const hub = this.hubRefusal(memory);
          if (hub && state.hub.status !== "outdated") return answer(hub);
          if (checked && !checked.ok) return answer(checked);
          return answer(await this.updateHub(memory));
        }
        case "setAutoUpdate":
          await this.chooseHere(memory, EXTENSION, command.value === true);
          return answer(DONE);
        case "bind": {
          if (!this.enabled) return answer(refused("READ_ONLY", "This build only reads the hub state."));
          if (!await this.refresh(memory)) return answer(this.hubRefusal(memory) ?? refused("HUB_FAILING", "Extension Hub does not answer."));
          if (!state.connected) return answer(refused("NOT_CONNECTED", "The extension is not connected in Extension Hub."));
          return answer(await this.proveFolder(memory, null));
        }
        case "dismissLastUpdate":
          state.lastUpdate = null;
          return answer(DONE);
        case "report":
          return { ok: true, report: this.report(memory) };
        case "updateComponent": {
          const known = componentById(state, command.componentId);
          const checked = await this.doPass(memory, known && isVersion(known.latestVersion) ? "no" : "force", false);
          if (this.reloading) return answer(DONE);
          const hub = this.hubRefusal(memory);
          if (hub) return answer(hub);
          if (checked && !checked.ok) return answer(checked);
          return answer(await this.startComponent(memory, command.componentId, command.install === true, command.force === true, true));
        }
        case "dismissComponent": {
          await this.doPass(memory, "no", false);
          if (this.reloading) return answer(DONE);
          const hub = this.hubRefusal(memory);
          if (hub) return answer(hub);
          return answer(await this.dismissComponent(memory, command.componentId));
        }
        case "setComponentAutoUpdate": {
          const id = command.componentId;
          if (typeof id !== "string" || !COMPONENT_ID.test(id) || id === EXTENSION) return answer(refused("COMPONENT_UNKNOWN", "This extension has no such component."));
          await this.chooseHere(memory, id, command.value === true);
          return answer(DONE);
        }
        default:
          return answer(refused("COMMAND_UNKNOWN", "The client does not know this command."));
      }
    }
    // ---- automatic updates: one choice, kept by the hub ----
    /** The switch of the extension. The pass takes the choice to the hub and, when it is on, acts on it. */
    async chooseHere(memory, target, value) {
      this.obey(memory, target, value);
      const { unsent } = memory.settings;
      if (this.enabled && !unsent.includes(target)) unsent.push(target);
      await this.doPass(memory, value ? "due" : "no", value);
    }
    obey(memory, target, value) {
      const { state, settings, internal } = memory;
      if (target === EXTENSION) {
        if (settings.autoUpdate !== value) this.log(memory, "settings.autoUpdate", { value });
        settings.autoUpdate = value;
        state.autoUpdate = value;
        if (!value && internal.waiting?.what === "update") {
          internal.waiting = null;
          state.waitingFor = [];
        }
        return;
      }
      if (settings.componentAutoUpdate[target] !== false !== value) this.log(memory, "settings.componentAutoUpdate", { component: target, value });
      settings.componentAutoUpdate[target] = value;
      const component = componentById(state, target);
      if (component) {
        component.autoUpdate = value;
        if (!value) component.waitingFor = [];
      }
      if (!value && internal.waiting?.what === "component" && internal.waiting.component === target) internal.waiting = null;
    }
    /**
     * The hub's word counts, except for a choice made here that it has not
     * heard yet. "Off" from the time before the hub kept the choice is told to
     * it once. A hub that sends no `autoUpdates` leaves the choice here.
     */
    async agree(memory, answer) {
      const kept = answer.autoUpdates;
      if (!this.enabled || !isObject3(kept)) return;
      const { settings, internal } = memory;
      for (const target of [EXTENSION, ...Object.keys(memory.state.components)]) {
        const here = target === EXTENSION ? settings.autoUpdate : settings.componentAutoUpdate[target] !== false;
        const there = typeof kept[target] === "boolean" ? kept[target] : null;
        const unsent = settings.unsent.includes(target);
        if (there !== here && (unsent || there === null && !here && internal.folderProven)) {
          try {
            await this.bridge.call("auto_update", { target, value: here });
          } catch (error) {
            this.log(memory, "auto_update.failed", { target, code: error instanceof HubError ? error.code : messageOf(error) });
            continue;
          }
        } else if (there !== null && !unsent) this.obey(memory, target, there);
        if (unsent) settings.unsent = settings.unsent.filter((entry) => entry !== target);
      }
    }
    /** Tells the hub with every question that this client obeys its choice: only then the hub shows a switch. */
    ask(action, fields = {}) {
      return this.bridge.call(action, this.enabled ? { ...fields, obeysAutoUpdates: this.platform.manifestVersion() } : fields);
    }
    /** Why nothing can be asked of the hub right now, if so. */
    hubRefusal(memory) {
      switch (memory.state.hub.status) {
        case "ok":
          return null;
        case "missing":
          return refused("HUB_MISSING", "Extension Hub is not installed.");
        case "forbidden":
          return refused("HUB_FORBIDDEN", "Extension Hub does not accept this extension.");
        case "outdated":
          return refused("HUB_OUTDATED", "Extension Hub has to be updated first.");
        default:
          return refused("HUB_FAILING", "Extension Hub does not answer.");
      }
    }
    // ---- one pass ----
    /** Returns what the check came to, when one was made. */
    async doPass(memory, check, automatic) {
      if (this.reloading) return null;
      const { state } = memory;
      try {
        await this.noteRun(memory);
        await this.ensureAlarms();
        const answer = await this.refresh(memory);
        await this.lookAtFolder(memory);
        if (answer) await this.confirmIfActivated(memory, answer);
        if (this.enabled && state.phase === "reload_pending") {
          await this.reload(memory, false, false);
          if (this.reloading) return null;
        }
        const seen = state.diskVersion;
        if (!answer) {
          if (state.hub.status === "failing") await this.retryLater(memory);
          return null;
        }
        await this.proveFolderIfNeeded(memory);
        let checked = null;
        const wanted = check === "force" || check === "now" || check === "due" && this.checkDue(memory);
        if (wanted && (this.enabled || check === "force")) checked = await this.check(memory, check === "force");
        if (automatic) await this.act(memory);
        if (this.reloading) return checked;
        if (this.enabled && state.phase === "reload_pending" && state.diskVersion !== seen) {
          await this.reload(memory, false, false);
          if (this.reloading) return checked;
        }
        await this.keepOperationAlarm(memory);
        if (state.diskVersion === null) await this.retryLater(memory);
        return checked;
      } catch (error) {
        this.log(memory, "pass.failed", { message: messageOf(error) });
        return refused("CLIENT_FAILED", messageOf(error));
      }
    }
    /** The retry alarm: pages may still be busy, and then the hub is not bothered. */
    async retry(memory) {
      if (this.reloading) return;
      const waiting = memory.internal.waiting;
      if (waiting) {
        const id = waiting.component;
        const component = waiting.what === "component" ? componentById(memory.state, id) : null;
        const reasons = waiting.what === "component" ? await this.componentReasons(id ?? "") : await this.reasons();
        if (reasons.length > 0) {
          if (waiting.what !== "component") memory.state.waitingFor = reasons;
          else if (component) component.waitingFor = reasons;
          await this.waitForPages(memory, waiting.what, id);
          return;
        }
      }
      await this.doPass(memory, "now", true);
    }
    async noteRun(memory) {
      if (this.noted) return;
      this.noted = true;
      const { state, internal } = memory;
      const running = this.platform.manifestVersion();
      state.runningVersion = running;
      const previous = internal.lastRunVersion;
      if (internal.reload && sameVersion(internal.reload.target, running)) internal.reload = null;
      if (previous === running) return;
      if (previous !== null && this.enabled) {
        state.lastUpdate = { version: running, previousVersion: previous, at: this.platform.now() };
        state.waitingFor = [];
        internal.waiting = null;
        this.log(memory, "version.changed", { from: previous, to: running });
        await this.hook("afterUpdate", () => this.options.afterUpdate?.({ version: running, previousVersion: previous }), memory);
      }
      internal.lastRunVersion = running;
    }
    async ensureAlarms() {
      if (!this.enabled) {
        for (const name of [CHECK_ALARM, RETRY_ALARM, OPERATION_ALARM])
          if (await this.platform.alarmGet(name)) await this.platform.alarmClear(name);
        return;
      }
      const existing = await this.platform.alarmGet(CHECK_ALARM);
      if (existing && existing.periodInMinutes === this.interval) return;
      await this.platform.alarmCreate(CHECK_ALARM, {
        delayInMinutes: this.interval * (0.5 + 0.5 * this.platform.random()),
        periodInMinutes: this.interval
      });
    }
    async readDiskVersion() {
      const manifest = await this.platform.readExtensionFile("manifest.json");
      if (manifest === null) return null;
      try {
        const parsed = JSON.parse(manifest);
        return isObject3(parsed) && isVersion(parsed.version) ? parsed.version : null;
      } catch {
        return null;
      }
    }
    /**
     * Reads the version in the folder and compares it with what the hub said.
     * Always after an answer of the hub, never before: the hub names a finished
     * replacement only once the files are in place, so a version read later is
     * never older than the operation. Read earlier, it can be, and the finished
     * update then looks like one this browser already runs.
     */
    async lookAtFolder(memory) {
      memory.state.diskVersion = await this.readDiskVersion();
      this.settlePhase(memory);
    }
    /** Asks the hub what it knows. Null when it could not be asked. */
    async refresh(memory) {
      try {
        const answer = await this.ask("status");
        this.takeStatus(memory, answer);
        await this.agree(memory, answer);
        return answer;
      } catch (error) {
        this.fail(memory, "status", error);
        if (memory.state.hub.status === "missing") await this.askReleases(memory);
        return null;
      }
    }
    /** The answer of `status` and `hello`. */
    takeStatus(memory, answer) {
      const { state, internal } = memory;
      const hub = state.hub;
      const before = hub.update;
      hub.version = text(answer.hubVersion) ?? hub.version;
      hub.update = hubUpdateOf(answer.hubUpdate);
      if (hub.version && hub.latestVersion && isVersion(hub.version) && isVersion(hub.latestVersion) && compareVersions(hub.latestVersion, hub.version) <= 0) hub.updateAvailable = false;
      const tooOld = hub.version !== null && hub.requiredVersion !== null && isVersion(hub.version) && isVersion(hub.requiredVersion) && compareVersions(hub.version, hub.requiredVersion) < 0;
      hub.status = tooOld ? "outdated" : "ok";
      if (!tooOld) hub.requiredVersion = null;
      if (hubUpdateRuns(before) && hub.update?.status === "succeeded") internal.checkTriedAt = null;
      state.releaseWithoutHub = null;
      if (state.error && (state.error.action === "status" || /^HUB_(MISSING|FORBIDDEN|FAILING|OUTDATED)$/.test(state.error.code))) state.error = null;
      state.connected = answer.connected === true;
      this.takeComponents(memory, answer.components);
      if (!state.connected) {
        state.bindingVerified = false;
        state.installedVersion = null;
        state.skippedVersion = null;
        state.operation = null;
        state.updateAvailable = false;
        return;
      }
      state.bindingVerified = answer.bindingVerified === true;
      state.installedVersion = text(answer.installedVersion);
      state.skippedVersion = text(answer.skippedVersion);
      state.operation = operationOf(answer.operation);
      if (state.installedVersion && state.latestVersion && isVersion(state.installedVersion) && isVersion(state.latestVersion) && compareVersions(state.latestVersion, state.installedVersion) <= 0) state.updateAvailable = false;
      const operation = state.operation;
      if (operation?.status === "failed" && operation.errorCode !== "CONFIRMATION_EXPIRED" && internal.failedOperationId !== operation.operationId) {
        internal.failedOperationId = operation.operationId;
        if (operation.version) this.countFailure(memory, operation.version);
        this.log(memory, "update.failed", { operation: operation.operationId, code: operation.errorCode });
      }
      if (operation?.status === "succeeded") internal.failure = null;
    }
    /** The `components` field of status, hello and check. A hub without it (or a product without any) has none. */
    takeComponents(memory, value) {
      const { state, settings, internal } = memory;
      const previous = state.components;
      const components = {};
      if (state.connected && isObject3(value)) {
        for (const [id, raw] of Object.entries(value)) {
          if (!COMPONENT_ID.test(id)) continue;
          const known = Object.prototype.hasOwnProperty.call(previous, id) ? previous[id] : void 0;
          const component = componentOf(raw, settings.componentAutoUpdate[id] !== false, known);
          if (component) components[id] = component;
        }
      }
      state.components = components;
      for (const [id, component] of Object.entries(components)) {
        const operation = component.operation;
        if (operation?.status === "failed" && internal.componentFailedOperations[id] !== operation.operationId) {
          internal.componentFailedOperations[id] = operation.operationId;
          if (operation.version && !operation.install) this.countComponentFailure(memory, id, operation.version);
          this.log(memory, "component.failed", { component: id, operation: operation.operationId, code: operation.errorCode });
        }
        if (operation?.status === "succeeded") delete internal.componentFailures[id];
      }
      const waiting = internal.waiting;
      if (waiting?.what === "component") {
        const component = componentById(state, waiting.component);
        if (!component || component.waitingFor.length === 0 || !component.autoUpdate) internal.waiting = null;
      }
    }
    settlePhase(memory) {
      const { state } = memory;
      const operation = state.operation;
      const disk = state.diskVersion;
      if (operation && OPERATION_IN_FLIGHT.has(operation.status)) state.phase = "updating";
      else if (disk !== null && !sameVersion(disk, state.runningVersion)) state.phase = "reload_pending";
      else if (operation?.status === "recovery_required") state.phase = "needs_hub";
      else if (operation?.status === "failed" && !sameVersion(operation.version, state.runningVersion)) state.phase = "failed";
      else state.phase = "idle";
      if (state.phase !== "reload_pending" && memory.internal.waiting?.what === "reload") {
        memory.internal.waiting = null;
        state.waitingFor = [];
      }
    }
    // ---- confirmation ----
    /**
     * The hub replaced the folder and waits to hear that the browser runs the
     * new version. Asked at every worker start, not only after an install event:
     * an unpacked extension gets that event at every reload.
     */
    async confirmIfActivated(memory, answer) {
      const { state } = memory;
      const operation = state.operation;
      if (!this.enabled || !operation || !operation.version) return;
      const waits = operation.status === "awaiting_confirmation" || operation.status === "failed" && operation.errorCode === "CONFIRMATION_EXPIRED";
      if (!waits || !sameVersion(operation.version, state.runningVersion)) return;
      const proofFile = isObject3(answer.operation) ? answer.operation.confirmProofFile : null;
      const proof = await readProof(this.platform, proofFile);
      if (proof === null) {
        this.log(memory, "confirm.no_proof", { operation: operation.operationId });
        return;
      }
      try {
        await this.bridge.call("confirm", { operationId: operation.operationId, version: operation.version, proof });
        operation.status = "succeeded";
        operation.errorCode = null;
        state.bindingVerified = true;
        state.folderMismatch = false;
        state.error = null;
        memory.internal.folderProven = true;
        memory.internal.failure = null;
        this.settlePhase(memory);
        this.log(memory, "confirm.done", { operation: operation.operationId, version: operation.version });
      } catch (error) {
        this.fail(memory, "confirm", error);
      }
    }
    // ---- folder proof ----
    async proveFolderIfNeeded(memory) {
      const { state, internal } = memory;
      if (!this.enabled || !state.connected || state.phase === "updating" || componentRuns(state)) return;
      const stray = this.strayOperation(memory);
      if (!stray && internal.folderProven) return;
      const now = this.platform.now();
      const wait = state.folderMismatch ? MISMATCH_RETRY_MS : PROOF_RETRY_MS;
      if (internal.proofTriedAt !== null && now >= internal.proofTriedAt && now - internal.proofTriedAt < wait) return;
      await this.proveFolder(memory, stray);
    }
    /**
     * An update that waits for a confirmation nobody can give: the managed
     * folder no longer holds that version, and this browser runs what it holds.
     */
    strayOperation(memory) {
      const { state } = memory;
      const operation = state.operation;
      if (operation?.status !== "awaiting_confirmation" || !operation.version || state.diskVersion === null) return null;
      if (sameVersion(operation.version, state.runningVersion) || sameVersion(operation.version, state.diskVersion)) return null;
      return sameVersion(state.installedVersion, state.diskVersion) ? operation : null;
    }
    /** A fresh nonce from a file the hub has just placed in the managed folder. */
    async freshProof(memory) {
      const hello = await this.ask("hello");
      this.takeStatus(memory, hello);
      await this.agree(memory, hello);
      await this.lookAtFolder(memory);
      if (!memory.state.connected) return { code: "NOT_CONNECTED", message: "The extension is not connected in Extension Hub." };
      if (text(hello.proofFile) === null)
        return { code: "PROOF_UNAVAILABLE", message: "Extension Hub could not write to the extension folder just now." };
      const proof = await readProof(this.platform, hello.proofFile);
      return proof === null ? { code: "FOLDER_NOT_LOADED", message: "The browser loads this extension from another folder than Extension Hub manages." } : { proof };
    }
    noteFolder(memory, loaded) {
      memory.state.folderMismatch = !loaded;
      memory.internal.folderProven = loaded;
      if (loaded) {
        memory.state.bindingVerified = true;
        memory.internal.proofTriedAt = null;
      }
    }
    async proveFolder(memory, stray) {
      memory.internal.proofTriedAt = this.platform.now();
      try {
        const fresh = await this.freshProof(memory);
        if (!("proof" in fresh)) {
          if (fresh.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          this.log(memory, "bind.refused", { code: fresh.code });
          return refused(fresh.code, fresh.message);
        }
        if (stray) {
          await this.bridge.call("abandon", { operationId: stray.operationId, reason: "RELOAD_VERSION_MISMATCH", proof: fresh.proof });
          if (memory.state.operation?.operationId === stray.operationId) {
            memory.state.operation.status = "failed";
            memory.state.operation.errorCode = "RELOAD_VERSION_MISMATCH";
          }
          memory.internal.failedOperationId = stray.operationId;
          if (stray.version) this.countFailure(memory, stray.version);
          this.log(memory, "abandon.done", { operation: stray.operationId });
        } else {
          await this.bridge.call("bind", { proof: fresh.proof });
          this.log(memory, "bind.done");
        }
        this.noteFolder(memory, true);
        this.settlePhase(memory);
        return DONE;
      } catch (error) {
        if (error instanceof HubError && error.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
        return this.fail(memory, stray ? "abandon" : "bind", error);
      }
    }
    // ---- checking ----
    checkDue(memory) {
      const tried = memory.internal.checkTriedAt;
      const now = this.platform.now();
      return tried === null || now < tried || now - tried >= this.interval * MINUTE;
    }
    async check(memory, force) {
      const { state, internal } = memory;
      const installedBefore = state.installedVersion;
      internal.checkTriedAt = this.platform.now();
      let answer;
      try {
        answer = await this.ask("check", force ? { force: true } : {});
      } catch (error) {
        await this.retryLater(memory);
        return this.fail(memory, "check", error);
      }
      state.connected = answer.connected === true;
      this.takeComponents(memory, answer.components);
      state.installedVersion = text(answer.installedVersion);
      state.latestVersion = text(answer.latestVersion);
      state.notes = text(answer.notes);
      state.publishedAt = text(answer.publishedAt);
      state.size = typeof answer.size === "number" ? answer.size : null;
      state.updateAvailable = answer.updateAvailable === true;
      state.skippedVersion = text(answer.skippedVersion);
      state.feedStale = answer.stale === true;
      state.feedError = text(answer.feedError);
      state.checkedAt = this.platform.now();
      const hub = isObject3(answer.hub) ? answer.hub : {};
      state.hub.version = text(hub.version) ?? text(answer.hubVersion) ?? state.hub.version;
      state.hub.latestVersion = text(hub.latestVersion);
      state.hub.updateAvailable = hub.updateAvailable === true;
      state.hub.feedError = text(hub.feedError);
      state.hub.requiredVersion = text(answer.requiredHubVersion);
      state.hub.status = state.feedError === "HUB_TOO_OLD" ? "outdated" : "ok";
      if (state.error?.action === "check") state.error = null;
      this.log(memory, "check.done", {
        latest: state.latestVersion,
        available: state.updateAvailable,
        feedError: state.feedError,
        hubLatest: state.hub.latestVersion
      });
      await this.agree(memory, answer);
      if (state.feedError !== null && state.feedError !== "HUB_TOO_OLD") await this.retryLater(memory);
      else internal.retryStep = 0;
      if (state.installedVersion !== installedBefore && await this.refresh(memory)) await this.lookAtFolder(memory);
      return DONE;
    }
    /** The next attempt after a failed check: 1, 2, 5, 10, then every 30 minutes. */
    async retryLater(memory) {
      if (!this.enabled) return;
      const step = Math.min(memory.internal.retryStep, RETRY_MINUTES.length - 1);
      memory.internal.retryStep += 1;
      await this.scheduleRetry(RETRY_MINUTES[step] ?? 30);
    }
    /** Never moves an earlier retry further away. */
    async scheduleRetry(minutes) {
      const now = this.platform.now();
      const when = now + minutes * MINUTE;
      const existing = await this.platform.alarmGet(RETRY_ALARM);
      if (existing && existing.scheduledTime > now && existing.scheduledTime <= when) return;
      await this.platform.alarmCreate(RETRY_ALARM, { when });
    }
    // ---- what happens on its own ----
    async act(memory) {
      const { state, settings, internal } = memory;
      if (!this.enabled || this.reloading) return;
      if (state.hub.status !== "ok" && state.hub.status !== "outdated") return;
      if (state.phase === "updating" || hubUpdateRuns(state.hub.update) || componentRuns(state)) return;
      if (settings.autoUpdate) {
        const now = this.platform.now();
        const hubTried = internal.hubUpdateTriedAt;
        if (state.hub.updateAvailable && (hubTried === null || now < hubTried || now - hubTried >= HUB_UPDATE_RETRY_MS)) {
          await this.updateHub(memory);
          if (hubUpdateRuns(state.hub.update)) return;
        }
        if (state.hub.status !== "ok") return;
        await this.actExtension(memory);
      }
      if (state.hub.status === "ok") await this.actComponents(memory);
    }
    async actExtension(memory) {
      const { state } = memory;
      if (!state.connected || !state.updateAvailable || state.phase !== "idle" && state.phase !== "failed") return;
      if (state.folderMismatch) return;
      if (state.operation?.status === "awaiting_confirmation") return;
      const hold = this.failureHold(memory);
      if (hold > 0) {
        await this.scheduleRetry(Math.ceil(hold / MINUTE));
        return;
      }
      const started = await this.startUpdate(memory, false, false);
      if (started.ok || started.code === "BUSY") return;
      if (TRANSIENT.has(started.code)) await this.retryLater(memory);
      else if (state.latestVersion) await this.scheduleRetry(this.countFailure(memory, state.latestVersion));
    }
    /**
     * A newer component is installed silently, through its maintenance
     * service, when the user has not turned that off. A component that needs
     * the interactive Setup or waits for repair is left to the user.
     */
    async actComponents(memory) {
      const { state } = memory;
      if (!state.connected || state.folderMismatch || state.phase !== "idle" && state.phase !== "failed") return;
      if (state.operation?.status === "awaiting_confirmation" || hubUpdateRuns(state.hub.update) || componentRuns(state)) return;
      for (const [id, component] of Object.entries(state.components)) {
        if (!component.autoUpdate || !component.updateAvailable || !component.brokerAvailable || component.needsFullSetup) continue;
        if (component.requiredHubVersion !== null || component.operation?.status === "recovery_required") continue;
        const version = component.latestVersion;
        if (!isVersion(version)) continue;
        const hold = this.componentFailureHold(memory, id, version);
        if (hold > 0) {
          await this.scheduleRetry(Math.ceil(hold / MINUTE));
          continue;
        }
        const started = await this.startComponent(memory, id, false, false, false);
        if (started.ok || started.code === "BUSY") return;
        if (TRANSIENT.has(started.code)) await this.retryLater(memory);
        else await this.scheduleRetry(this.countComponentFailure(memory, id, version));
        return;
      }
    }
    /** Counts a failed automatic update; returns the minutes to wait before the next. */
    countFailure(memory, version) {
      memory.internal.failure = this.nextFailure(memory.internal.failure, version);
      return failureMinutes(memory.internal.failure);
    }
    countComponentFailure(memory, id, version) {
      const failure = this.nextFailure(memory.internal.componentFailures[id] ?? null, version);
      memory.internal.componentFailures[id] = failure;
      return failureMinutes(failure);
    }
    nextFailure(previous, version) {
      return { version, count: previous && previous.version === version ? previous.count + 1 : 1, at: this.platform.now() };
    }
    /** Milliseconds until the release that failed may be tried again; zero when it may. */
    failureHold(memory) {
      return this.holdOf(memory.internal.failure, memory.state.latestVersion);
    }
    componentFailureHold(memory, id, version) {
      return this.holdOf(memory.internal.componentFailures[id] ?? null, version);
    }
    holdOf(failure, version) {
      if (!failure || failure.version !== version) return 0;
      const wait = failureMinutes(failure) * MINUTE;
      const now = this.platform.now();
      return now >= failure.at && now - failure.at < wait ? failure.at + wait - now : 0;
    }
    // ---- updating ----
    async startUpdate(memory, force, manual) {
      const { state } = memory;
      if (!this.enabled) return refused("READ_ONLY", "This build only reads the hub state.");
      if (!state.connected) return refused("NOT_CONNECTED", "The extension is not connected in Extension Hub.");
      if (state.phase === "updating") return DONE;
      if (componentRuns(state)) return refused("UPDATE_IN_PROGRESS", "A component update has to finish first.");
      const version = state.latestVersion;
      if (!state.updateAvailable || !isVersion(version)) return refused("NOTHING_TO_DO", "There is no newer release to install.");
      if (!force) {
        const reasons = await this.reasons();
        if (reasons.length > 0) {
          state.waitingFor = reasons;
          if (memory.settings.autoUpdate) await this.waitForPages(memory, "update");
          return refused("BUSY", "Pages of the extension are busy.", reasons);
        }
      }
      state.waitingFor = [];
      memory.internal.waiting = null;
      try {
        await this.hook("beforeUpdate", () => this.options.beforeUpdate?.({ version }), memory);
        const fresh = await this.freshProof(memory);
        if (!("proof" in fresh)) {
          if (fresh.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          return this.fail(memory, "apply", new HubError(fresh.code, fresh.message));
        }
        const phase = memory.state.phase;
        if (phase === "updating") {
          await this.keepOperationAlarm(memory);
          this.pollSoon();
          return DONE;
        }
        if (phase === "reload_pending") return await this.reload(memory, force, manual);
        if (!manual && !memory.settings.autoUpdate) return DONE;
        const operationId = this.platform.uuid();
        const answer = await this.bridge.call("apply", { operationId, version, proof: fresh.proof });
        state.operation = {
          operationId: text(answer.operationId) ?? operationId,
          status: text(answer.status) ?? "queued",
          version: text(answer.version) ?? version,
          errorCode: null,
          previousVersion: state.installedVersion,
          canRollback: false,
          rollbackVersion: null
        };
        state.phase = "updating";
        state.error = null;
        this.noteFolder(memory, true);
        this.log(memory, "apply.started", { operation: state.operation.operationId, version, manual });
        await this.keepOperationAlarm(memory);
        this.pollSoon();
        return DONE;
      } catch (error) {
        if (error instanceof HubError) {
          if (error.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          if (error.code === "HUB_TOO_OLD") state.hub.status = "outdated";
          if (error.code === "VERSION_MISMATCH" || error.code === "UPDATE_NOT_NEWER") memory.internal.checkTriedAt = null;
        }
        return this.fail(memory, "apply", error);
      }
    }
    async updateHub(memory) {
      const { state } = memory;
      if (!this.enabled) return refused("READ_ONLY", "This build only reads the hub state.");
      if (hubUpdateRuns(state.hub.update)) return DONE;
      memory.internal.hubUpdateTriedAt = this.platform.now();
      const operationId = this.platform.uuid();
      try {
        const answer = await this.bridge.call("hub_update", { operationId });
        state.hub.update = hubUpdateOf(answer.hubUpdate) ?? { operationId, status: "queued", version: state.hub.latestVersion, errorCode: null };
        this.log(memory, "hub_update.started", { version: state.hub.update.version });
        await this.keepOperationAlarm(memory);
        this.pollSoon();
        return DONE;
      } catch (error) {
        if (error instanceof HubError && error.code === "HUB_UP_TO_DATE") {
          state.hub.updateAvailable = false;
          return refused("NOTHING_TO_DO", "Extension Hub is already up to date.");
        }
        return this.fail(memory, "hub_update", error);
      }
    }
    // ---- components ----
    /**
     * Starts a component update; `install` asks for the interactive full Setup.
     * The hub reads the catalog itself and checks the version this client saw.
     */
    async startComponent(memory, id, install, force, manual) {
      const { state, internal } = memory;
      if (!this.enabled) return refused("READ_ONLY", "This build only reads the hub state.");
      if (!state.connected) return refused("NOT_CONNECTED", "The extension is not connected in Extension Hub.");
      const component = componentById(state, id);
      if (!component) return refused("COMPONENT_UNKNOWN", "Extension Hub knows no such component of this extension.");
      if (component.operation && COMPONENT_IN_FLIGHT.has(component.operation.status)) return DONE;
      if (componentRuns(state) || state.phase === "updating" || state.operation?.status === "awaiting_confirmation")
        return refused("UPDATE_IN_PROGRESS", "Another update has to finish first.");
      if (hubUpdateRuns(state.hub.update)) return refused("HUB_UPDATING", "Extension Hub is updating itself.");
      if (component.requiredHubVersion !== null) return refused("HUB_OUTDATED", "Extension Hub has to be updated first.");
      const version = component.latestVersion;
      if (!isVersion(version) || !install && !component.updateAvailable)
        return refused("NOTHING_TO_DO", "There is no newer version of this component to install.");
      if (!force) {
        const reasons = await this.componentReasons(id);
        if (reasons.length > 0) {
          component.waitingFor = reasons;
          if (component.autoUpdate && !install) await this.waitForPages(memory, "component", id);
          return refused("BUSY", "Pages of the extension are busy.", reasons);
        }
      }
      component.waitingFor = [];
      if (internal.waiting?.what === "component" && internal.waiting.component === id) internal.waiting = null;
      try {
        const fresh = await this.freshProof(memory);
        if (!("proof" in fresh)) {
          if (fresh.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          return this.fail(memory, "component_apply", new HubError(fresh.code, fresh.message));
        }
        if (!manual && componentById(state, id)?.autoUpdate === false) return DONE;
        const operationId = this.platform.uuid();
        const answer = await this.bridge.call("component_apply", { componentId: id, operationId, version, install, proof: fresh.proof });
        const operation = {
          operationId: text(answer.operationId) ?? operationId,
          status: text(answer.status) ?? "queued",
          version: text(answer.version) ?? version,
          errorCode: null,
          install,
          downloadedBytes: null,
          totalBytes: null
        };
        const current = componentById(state, id);
        if (current) {
          current.operation = operation;
          current.waitingFor = [];
        }
        if (state.error?.action.startsWith("component_")) state.error = null;
        this.noteFolder(memory, true);
        this.log(memory, "component.started", { component: id, operation: operation.operationId, version, install, manual });
        await this.keepOperationAlarm(memory);
        this.pollSoon();
        return DONE;
      } catch (error) {
        if (error instanceof HubError) {
          if (error.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          if (["VERSION_MISMATCH", "COMPONENT_NOT_NEWER", "UPDATER_UPGRADE_REQUIRED"].includes(error.code)) internal.checkTriedAt = null;
        }
        return this.fail(memory, "component_apply", error);
      }
    }
    /** Closes a failed component update, or one that waits for repair, in the hub's journal. */
    async dismissComponent(memory, id) {
      const { state } = memory;
      if (!this.enabled) return refused("READ_ONLY", "This build only reads the hub state.");
      if (!state.connected) return refused("NOT_CONNECTED", "The extension is not connected in Extension Hub.");
      const component = componentById(state, id);
      if (!component) return refused("COMPONENT_UNKNOWN", "Extension Hub knows no such component of this extension.");
      const operation = component.operation;
      if (!operation || operation.status !== "failed" && operation.status !== "recovery_required")
        return refused("NOTHING_TO_DO", "No failed component update waits to be closed.");
      try {
        const fresh = await this.freshProof(memory);
        if (!("proof" in fresh)) {
          if (fresh.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
          return this.fail(memory, "component_dismiss", new HubError(fresh.code, fresh.message));
        }
        const answer = await this.bridge.call("component_dismiss", { componentId: id, operationId: operation.operationId, proof: fresh.proof });
        const current = componentById(state, id)?.operation;
        if (current?.operationId === operation.operationId) current.status = text(answer.status) ?? "dismissed";
        if (state.error?.action.startsWith("component_")) state.error = null;
        this.noteFolder(memory, true);
        this.log(memory, "component.dismissed", { component: id, operation: operation.operationId });
        return DONE;
      } catch (error) {
        if (error instanceof HubError && error.code === "FOLDER_NOT_LOADED") this.noteFolder(memory, false);
        return this.fail(memory, "component_dismiss", error);
      }
    }
    async keepOperationAlarm(memory) {
      if (!this.enabled) return;
      const busy = memory.state.phase === "updating" || hubUpdateRuns(memory.state.hub.update) || componentRuns(memory.state);
      const existing = await this.platform.alarmGet(OPERATION_ALARM);
      if (busy && !existing) await this.platform.alarmCreate(OPERATION_ALARM, { delayInMinutes: 1, periodInMinutes: 1 });
      if (!busy && existing) await this.platform.alarmClear(OPERATION_ALARM);
    }
    /** While this worker lives, an update is followed every two seconds; the alarm is the fallback. */
    pollSoon() {
      if (this.polling) return;
      this.polling = true;
      const follow = async () => {
        try {
          for (let round = 0; round < FAST_POLL_LIMIT && !this.reloading; round += 1) {
            await this.platform.sleep(FAST_POLL_MS);
            const state = await this.pass("due");
            if (state.phase !== "updating" && !hubUpdateRuns(state.hub.update) && !componentRuns(state)) break;
          }
        } finally {
          this.polling = false;
        }
      };
      follow().catch(() => void 0);
    }
    // ---- reloading ----
    /** Reloads the extension onto the files that are already in its folder. */
    async reload(memory, force, manual) {
      const { state, internal } = memory;
      if (!this.enabled) return refused("READ_ONLY", "This build only reads the hub state.");
      const target = state.diskVersion;
      if (target === null || sameVersion(target, state.runningVersion))
        return refused("NOTHING_TO_DO", "The extension already runs the files in its folder.");
      const guard = internal.reload?.target === target ? internal.reload : null;
      if (!manual && guard && guard.count >= MAX_RELOADS) {
        const message = "The browser did not pick up the new files. Reload the extension on the extensions page.";
        if (state.error?.code !== "RELOAD_NOT_APPLIED")
          state.error = { action: "reload", code: "RELOAD_NOT_APPLIED", message, at: this.platform.now() };
        return refused("RELOAD_NOT_APPLIED", message);
      }
      if (!force) {
        const reasons = await this.reasons();
        if (reasons.length > 0) {
          state.waitingFor = reasons;
          await this.waitForPages(memory, "reload");
          return refused("BUSY", "Pages of the extension are busy.", reasons);
        }
      }
      state.waitingFor = [];
      internal.waiting = null;
      await this.hook("beforeReload", () => this.options.beforeReload?.({ from: state.runningVersion, to: target }), memory);
      internal.reload = { target, from: state.runningVersion, count: (guard?.count ?? 0) + 1, at: this.platform.now() };
      this.log(memory, "reload", { from: state.runningVersion, to: target, manual });
      await saveMemory(this.platform, memory);
      this.reloading = true;
      this.platform.reload();
      return DONE;
    }
    async waitForPages(memory, what, component) {
      const waiting = memory.internal.waiting;
      const same = waiting?.what === what && waiting.component === component ? waiting : null;
      const step = same ? Math.min(same.step + 1, WAIT_MINUTES.length - 1) : 0;
      memory.internal.waiting = component === void 0 ? { what, since: same?.since ?? this.platform.now(), step } : { what, component, since: same?.since ?? this.platform.now(), step };
      await this.scheduleRetry(WAIT_MINUTES[step] ?? 5);
    }
    reasons() {
      const ask = this.options.busyReasons;
      return ask ? this.cleanReasons(() => ask()) : Promise.resolve([]);
    }
    componentReasons(componentId) {
      const ask = this.options.componentBusyReasons;
      return ask ? this.cleanReasons(() => ask({ componentId })) : this.reasons();
    }
    async cleanReasons(ask) {
      try {
        const reasons = await ask();
        if (!Array.isArray(reasons)) return [];
        const known = /* @__PURE__ */ new Set();
        const result = [];
        for (const reason of reasons) {
          if (!isObject3(reason) || typeof reason.id !== "string" || reason.id === "" || known.has(reason.id)) continue;
          known.add(reason.id);
          result.push(typeof reason.label === "string" && reason.label ? { id: reason.id, label: reason.label } : { id: reason.id });
        }
        return result;
      } catch {
        return [{ id: "busy-check-failed" }];
      }
    }
    // ---- without a hub ----
    /** Once a day: is there a release at all. Nothing is ever installed from this answer. */
    async askReleases(memory) {
      const repository = this.options.releasesRepository;
      if (!this.enabled || !repository || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository)) return;
      const { state, internal } = memory;
      const now = this.platform.now();
      if (internal.releaseAskedAt !== null && now >= internal.releaseAskedAt && now - internal.releaseAskedAt < RELEASE_ASK_MS) return;
      internal.releaseAskedAt = now;
      try {
        const release = await this.platform.fetchJson(`https://api.github.com/repos/${repository}/releases/latest`);
        const tag = isObject3(release) ? text(release.tag_name) : null;
        const version = tag?.replace(/^v/, "") ?? null;
        state.releaseWithoutHub = isVersion(version) && compareVersions(version, state.runningVersion) > 0 ? { version, checkedAt: now } : null;
        this.log(memory, "releases.asked", { version });
      } catch (error) {
        this.log(memory, "releases.failed", { message: messageOf(error) });
      }
    }
    // ---- small things ----
    async hook(name, call, memory) {
      const returned = new AbortController();
      try {
        await Promise.race([Promise.resolve().then(call), this.platform.sleep(HOOK_LIMIT_MS, returned.signal)]);
      } catch (error) {
        this.log(memory, "hook.failed", { hook: name, message: messageOf(error) });
      } finally {
        returned.abort();
      }
    }
    fail(memory, action, error) {
      const known = error instanceof HubError ? error : new HubError("CLIENT_FAILED", messageOf(error));
      if (known.unreachable) memory.state.hub.status = known.unreachable;
      memory.state.error = { action, code: known.code, message: known.message, at: this.platform.now() };
      this.log(memory, `${action}.failed`, { code: known.code });
      return refused(known.code, known.message);
    }
    log(memory, event, detail = {}) {
      memory.log.push({ ...detail, t: this.platform.now(), event });
    }
    report(memory) {
      const agent = globalThis.navigator?.userAgent ?? null;
      return JSON.stringify({
        generatedAt: new Date(this.platform.now()).toISOString(),
        clientVersion: CLIENT_VERSION,
        productId: this.options.productId,
        hostName: this.options.hostName,
        browser: agent,
        state: memory.state,
        settings: memory.settings,
        internal: memory.internal,
        log: memory.log
      }, null, 2);
    }
  };
  function snapshot(state) {
    return JSON.parse(JSON.stringify(state));
  }
  function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
  }

  // src/pages.ts
  var BUSY_QUESTION = "extension-hub:busy?";
  var BUSY_ANSWER = "extension-hub:busy";
  var PAGE_CONTEXTS = ["TAB", "POPUP", "SIDE_PANEL"];
  function isObject4(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function stateOf(value) {
    return isObject4(value) && value.schema === 1 ? value : null;
  }
  function ownStateOf(value, runningVersion) {
    const state = stateOf(value);
    return state && state.runningVersion === runningVersion ? state : null;
  }
  function reasonsOf(value) {
    if (!Array.isArray(value)) return [];
    const reasons = [];
    for (const item of value) {
      if (!isObject4(item) || typeof item.id !== "string" || item.id === "") continue;
      reasons.push(typeof item.label === "string" && item.label ? { id: item.id, label: item.label } : { id: item.id });
    }
    return reasons;
  }
  async function sendCommand(command) {
    const answer = await chromeApi().runtime.sendMessage({ ...command, type: MESSAGE_TYPE });
    if (!isObject4(answer) || typeof answer.ok !== "boolean") throw new Error("The extension worker did not answer.");
    return answer;
  }
  async function readState() {
    const api = chromeApi();
    const stored = await api.storage.local.get([STATE_KEY]);
    return ownStateOf(stored[STATE_KEY], api.runtime.getManifest().version);
  }
  function watchState(listener) {
    const api = chromeApi();
    const onChanged = (changes, area) => {
      if (area !== "local") return;
      const state = ownStateOf(changes[STATE_KEY]?.newValue, api.runtime.getManifest().version);
      if (state) listener(state);
    };
    api.storage.onChanged.addListener(onChanged);
    return () => api.storage.onChanged.removeListener(onChanged);
  }
  function answerBusyQuestions(getReasons) {
    const api = chromeApi();
    const onMessage = (message, sender) => {
      if (!isObject4(message) || message.type !== BUSY_QUESTION || typeof message.id !== "string" || !isOwnPage(api, sender))
        return void 0;
      const id = message.id;
      Promise.resolve().then(getReasons).then(reasonsOf, () => [{ id: "busy-check-failed" }]).then((reasons) => api.runtime.sendMessage({ type: BUSY_ANSWER, id, reasons })).catch(() => void 0);
      return void 0;
    };
    api.runtime.onMessage.addListener(onMessage);
    return () => api.runtime.onMessage.removeListener(onMessage);
  }
  function askPages(options = {}) {
    const api = chromeApi();
    const timeoutMs = typeof options.timeoutMs === "number" && options.timeoutMs > 0 ? options.timeoutMs : 1500;
    const silentIsBusy = options.silentPagesAreBusy !== false;
    const open = /* @__PURE__ */ new Map();
    let asked = 0;
    api.runtime.onMessage.addListener((message, sender) => {
      if (!isObject4(message) || message.type !== BUSY_ANSWER || typeof message.id !== "string" || !isOwnPage(api, sender))
        return void 0;
      const question = open.get(message.id);
      if (!question) return void 0;
      question.answers += 1;
      question.reasons.push(...reasonsOf(message.reasons));
      if (question.expected !== null && question.answers >= question.expected) question.finish();
      return void 0;
    });
    return async () => {
      let pages = null;
      try {
        if (api.runtime.getContexts) pages = (await api.runtime.getContexts({ contextTypes: PAGE_CONTEXTS })).length;
      } catch {
        pages = null;
      }
      if (pages === 0) return [];
      asked += 1;
      const id = `${Date.now().toString(36)}-${asked}`;
      const question = { reasons: [], answers: 0, expected: pages, finish: () => void 0 };
      const answered = new Promise((resolve) => {
        question.finish = resolve;
        setTimeout(resolve, timeoutMs);
      });
      open.set(id, question);
      api.runtime.sendMessage({ type: BUSY_QUESTION, id }).catch(() => void 0);
      await answered;
      open.delete(id);
      const seen = /* @__PURE__ */ new Set();
      const reasons = question.reasons.filter((reason) => !seen.has(reason.id) && Boolean(seen.add(reason.id)));
      if (silentIsBusy && pages !== null && question.answers < pages) reasons.push({ id: "page-silent" });
      return reasons;
    };
  }

  // src/index.ts
  var HUB_CLIENT_VERSION = CLIENT_VERSION;
  var HUB_STATE_KEY = STATE_KEY;
  function createHubClient(options) {
    return createClient(options);
  }
  function pageBusyReasons(options) {
    return askPages(options);
  }
  function reportBusyReasons(getReasons) {
    return answerBusyQuestions(getReasons);
  }
  function sendHubCommand(command) {
    return sendCommand(command);
  }
  function readHubState() {
    return readState();
  }
  function watchHubState(listener) {
    return watchState(listener);
  }
  function compareVersions2(first, second) {
    return compareVersions(first, second);
  }
  return __toCommonJS(index_exports);
})();
