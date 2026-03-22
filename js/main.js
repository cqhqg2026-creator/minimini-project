const tags = [];

const tools = [
  { key: "draft", label: "草稿", icon: "" },
  { key: "quick", label: "快速", icon: "" },
  { key: "image", label: "图像生成", icon: "" },
  { key: "code", label: "编程", icon: "" },
  { key: "power", label: "超能模式（Beta）", icon: "" },
  { key: "ppt", label: "PPT 生成", icon: "" },
  { key: "write", label: "帮我写作", icon: "" },
  { key: "more", label: "更多", icon: "" },
  { key: "voice", label: "语音输入", icon: "" }
];

const seedConversations = [];

const runtimeConfig = {
  GEMINI_API_KEY_MAIN: globalThis.GEMINI_API_KEY_MAIN || globalThis.APP_CONFIG?.GEMINI_API_KEY_MAIN || "",
  SEARCH_AGENT_KEY: globalThis.SEARCH_AGENT_KEY || globalThis.APP_CONFIG?.SEARCH_AGENT_KEY || "",
  VECTOR_DB_KEY: globalThis.VECTOR_DB_KEY || globalThis.APP_CONFIG?.VECTOR_DB_KEY || "",
  CHAT_API_URL: globalThis.CHAT_API_URL || "/api/chat",
  ORCHESTRATOR_API_URL: globalThis.ORCHESTRATOR_API_URL || "/api/story/orchestrate",
  CONVERSATIONS_API_URL: globalThis.CONVERSATIONS_API_URL || "/api/conversations",
  hasGeminiKey: false
};

const chatInput = document.getElementById("chat-input");
const sendButton = document.getElementById("send-button");
const tagList = document.getElementById("tag-list");
const historyList = document.getElementById("history-list");
const toolbar = document.getElementById("toolbar");
const messageList = document.getElementById("message-list");
const conversationEmpty = document.getElementById("conversation-empty");
const modeIndicator = document.getElementById("mode-indicator");
const statusText = document.getElementById("status-text");
const pageTitle = document.getElementById("page-title");
const profileButton = document.getElementById("profile-button");
const newDialogButton = document.querySelector('[data-page="new-dialog"]');
const exportWordButton = document.getElementById("export-word-button");
const agentToggleButton = document.getElementById("agent-toggle-button");
const resetContextButton = document.getElementById("reset-context-button");
const assetPersona = document.getElementById("asset-persona");
const assetHook = document.getElementById("asset-hook");
const assetNaming = document.getElementById("asset-naming");

const draftStorageKey = "storybuilder-draft";
const historyStorageKey = "storybuilder-conversations";
const cacheStorageKey = "storybuilder-context-cache";
const agentBypassStorageKey = "storybuilder-bypass-agent-limits";
const removedLegacyConversationIds = new Set(["seed-1"]);
const removedLegacyConversationTitles = new Set(["世界观首稿示例"]);
let activeTool = "";
let currentSessionId = "";
let conversations = [];
let openedMenuId = "";
let historyMenuPortal = null;
let bypassAgentLimits = localStorage.getItem(agentBypassStorageKey) === "1";

const sanitizeLegacyTerms = (text) => {
  return String(text || "");
};

const encodeHtml = (text) =>
  String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const skillTree = {
  WorldBuilder: ["World_Design"],
  CharacterBuilder: ["Character_Design"],
  OutlineBuilder: ["Outline_1000"],
  TrailerBuilder: ["Trailer_Script"],
  InteractionGate: ["User_Confirmation"]
};

const normalizeRecord = (record) => {
  if (!record || typeof record !== "object") {
    return null;
  }

  const id = typeof record.id === "string" ? record.id : "";
  const title = sanitizeLegacyTerms(typeof record.title === "string" ? record.title : "");
  const userMessage = sanitizeLegacyTerms(typeof record.userMessage === "string" ? record.userMessage : "");
  const aiMessage = sanitizeLegacyTerms(typeof record.aiMessage === "string" ? record.aiMessage : "");
  const type = record.type === "mobile" ? "mobile" : "normal";
  const pinned = Boolean(record.pinned);
  const updatedAt = Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now();
  const hook = sanitizeLegacyTerms(typeof record.hook === "string" ? record.hook : "");
  const persona = sanitizeLegacyTerms(typeof record.persona === "string" ? record.persona : "");
  const naming = sanitizeLegacyTerms(typeof record.naming === "string" ? record.naming : "").replace(/^HS-项目名-/, "HS-故事名-");
  const normalizedMessages = Array.isArray(record.messages)
    ? record.messages
        .filter((item) => item && typeof item === "object")
        .map((item) => ({
          role: item.role === "ai" ? "ai" : "user",
          content: sanitizeLegacyTerms(typeof item.content === "string" ? item.content : "").trim()
        }))
        .filter((item) => item.content)
    : [];

  if (!id || !title) {
    return null;
  }

  const messages =
    normalizedMessages.length > 0
      ? normalizedMessages
      : userMessage || aiMessage
        ? [
            { role: "user", content: userMessage || "暂无" },
            { role: "ai", content: aiMessage || "暂无" }
          ]
        : [];

  return { id, title, userMessage, aiMessage, messages, type, pinned, updatedAt, hook, persona, naming };
};

const sortConversations = (list) => {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return a.pinned ? -1 : 1;
    }
    return b.updatedAt - a.updatedAt;
  });
};

const loadCache = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(cacheStorageKey) || "{}");
    return typeof parsed === "object" && parsed ? parsed : {};
  } catch {
    return {};
  }
};

const saveCache = (cache) => {
  localStorage.setItem(cacheStorageKey, JSON.stringify(cache));
};

const createEmptySessionCache = () => ({
  cachedEpisodes: [],
  storyBuilderState: createStoryState(),
  updatedAt: Date.now()
});

const getSessionCache = (sessionId) => {
  const cache = loadCache();
  const validSessionId = typeof sessionId === "string" && sessionId ? sessionId : "default";
  if (cache.sessions && typeof cache.sessions === "object") {
    const rawSession = cache.sessions[validSessionId];
    if (rawSession && typeof rawSession === "object") {
      return {
        cachedEpisodes: Array.isArray(rawSession.cachedEpisodes) ? rawSession.cachedEpisodes.slice(-50) : [],
        storyBuilderState: normalizeStoryState(rawSession),
        updatedAt: Number.isFinite(rawSession.updatedAt) ? rawSession.updatedAt : Date.now()
      };
    }
    return createEmptySessionCache();
  }
  if (Array.isArray(cache.cachedEpisodes) || (cache.storyBuilderState && typeof cache.storyBuilderState === "object")) {
    return {
      cachedEpisodes: Array.isArray(cache.cachedEpisodes) ? cache.cachedEpisodes.slice(-50) : [],
      storyBuilderState: normalizeStoryState(cache),
      updatedAt: Number.isFinite(cache.updatedAt) ? cache.updatedAt : Date.now()
    };
  }
  return createEmptySessionCache();
};

const saveSessionCache = (sessionId, sessionCache) => {
  const cache = loadCache();
  const validSessionId = typeof sessionId === "string" && sessionId ? sessionId : "default";
  const sessions = cache.sessions && typeof cache.sessions === "object" ? cache.sessions : {};
  sessions[validSessionId] = {
    cachedEpisodes: Array.isArray(sessionCache.cachedEpisodes) ? sessionCache.cachedEpisodes.slice(-50) : [],
    storyBuilderState: normalizeStoryState(sessionCache),
    updatedAt: Number.isFinite(sessionCache.updatedAt) ? sessionCache.updatedAt : Date.now()
  };
  saveCache({ sessions });
};

const removeSessionCache = (sessionId) => {
  const validSessionId = typeof sessionId === "string" && sessionId ? sessionId : "";
  if (!validSessionId) {
    return;
  }
  const cache = loadCache();
  if (!cache.sessions || typeof cache.sessions !== "object" || !cache.sessions[validSessionId]) {
    return;
  }
  const sessions = { ...cache.sessions };
  delete sessions[validSessionId];
  saveCache({ sessions });
};

const loadConversations = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(historyStorageKey) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    const normalized = parsed.map(normalizeRecord).filter(Boolean);
    const filtered = normalized.filter((item) => !removedLegacyConversationIds.has(item.id) && !removedLegacyConversationTitles.has(item.title));
    if (filtered.length !== normalized.length) {
      localStorage.setItem(historyStorageKey, JSON.stringify(filtered));
    }
    return sortConversations(filtered);
  } catch {
    return [];
  }
};

const saveConversations = () => {
  localStorage.setItem(historyStorageKey, JSON.stringify(conversations));
};

const setStatus = (text) => {
  if (statusText instanceof HTMLParagraphElement) {
    statusText.textContent = text;
  }
};

const createMessageItem = (role, title, body) => {
  const item = document.createElement("li");
  item.className = `message ${role === "user" ? "message--user" : "message--ai"}`;

  const titleNode = document.createElement("h3");
  titleNode.className = "message__title";
  titleNode.textContent = title;

  const bodyNode = document.createElement("p");
  bodyNode.className = "message__body";
  bodyNode.textContent = body;

  item.append(titleNode, bodyNode);
  return item;
};

const renderCurrentConversation = (conversation) => {
  if (!(messageList instanceof HTMLUListElement)) {
    return;
  }

  messageList.innerHTML = "";
  if (conversationEmpty instanceof HTMLParagraphElement) {
    conversationEmpty.hidden = Boolean(conversation);
  }
  if (!conversation) {
    return;
  }
  const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
  messages.forEach((item) => {
    const isAi = item.role === "ai";
    const node = createMessageItem(isAi ? "ai" : "user", isAi ? "AI 输出" : "用户需求", item.content || "暂无");
    messageList.appendChild(node);
  });
  if (conversationEmpty instanceof HTMLParagraphElement) {
    conversationEmpty.hidden = messages.length > 0;
  }
  messageList.scrollTop = messageList.scrollHeight;
};

const updateAssetLibrary = (conversation) => {
  if (assetPersona instanceof HTMLParagraphElement) {
    assetPersona.textContent = conversation?.persona || "等待生成主角画像...";
  }
  if (assetHook instanceof HTMLParagraphElement) {
    assetHook.textContent = conversation?.hook || "等待生成钩子...";
  }
  if (assetNaming instanceof HTMLParagraphElement) {
    assetNaming.textContent = conversation?.naming || "HS-剧本名-E01-S01-01";
  }
};

const getConversationById = (id) => conversations.find((item) => item.id === id) || null;

const ensureCurrentConversation = () => {
  if (!currentSessionId || !getConversationById(currentSessionId)) {
    currentSessionId = conversations[0]?.id || "";
  }
};

const requestJson = async (url, options) => {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error("request_failed");
  }
  return response.json();
};

const loadRuntimeConfig = async () => {
  try {
    const payload = await requestJson("/api/runtime-config", { method: "GET" });
    if (payload && typeof payload === "object") {
      Object.assign(runtimeConfig, payload);
    }
  } catch {
  }
};

const mapConversationsFromApi = (payload) => {
  const list = Array.isArray(payload) ? payload : Array.isArray(payload?.items) ? payload.items : [];
  return sortConversations(list.map(normalizeRecord).filter(Boolean));
};

const refreshHistoryFromApi = async () => {
  try {
    const payload = await requestJson(runtimeConfig.CONVERSATIONS_API_URL, { method: "GET" });
    const mapped = mapConversationsFromApi(payload);
    if (mapped.length > 0) {
      conversations = mapped;
      ensureCurrentConversation();
      saveConversations();
    }
    return true;
  } catch {
    return false;
  }
};

const formatSceneCode = (episodeNo, sceneNo, shotNo) => {
  const e = String(episodeNo).padStart(2, "0");
  const s = String(sceneNo).padStart(2, "0");
  const m = String(shotNo).padStart(2, "0");
  return `HS-短剧名-E${e}-S${s}-${m}`;
};

const createStoryState = () => ({
  step: 0,
  concept: "",
  world: "",
  character: "",
  outline: ""
});

const normalizeStoryState = (cache) => {
  const raw = cache?.storyBuilderState;
  if (!raw || typeof raw !== "object") {
    return createStoryState();
  }
  return {
    step: Number.isFinite(raw.step) ? Math.max(0, Math.min(3, Number(raw.step))) : 0,
    concept: typeof raw.concept === "string" ? raw.concept : "",
    world: typeof raw.world === "string" ? raw.world : "",
    character: typeof raw.character === "string" ? raw.character : "",
    outline: typeof raw.outline === "string" ? raw.outline : ""
  };
};

const buildSystemPrompt = () => {
  return [
    "你是 StoryBuilderAgent，总调度电影故事四步构建流程。",
    "必须按顺序执行：世界观 -> 人物设定 -> 1000字内大纲 -> 2分钟预告片剧本。",
    "每一步输出后必须提示用户确认，未确认不得自动跳到下一步。",
    "根据用户确认词推进步骤：确认世界观->人物，确认人物->大纲，确认大纲->预告片。",
    "非确认输入视为当前步骤的修改意见，只重写当前步骤内容。",
    "输出语言需具备画面感、商业性、情绪冲击力，并保持可直接提案。"
  ].join("\n");
};

const readEpisodeNo = (instruction) => {
  const found = instruction.match(/第\s*(\d+)\s*集/);
  return found ? Number(found[1]) : 1;
};

const inferAction = (instruction) => {
  if (/确认世界观|世界观确认|确认此世界观/.test(instruction)) {
    return "confirm_world";
  }
  if (/确认人物|人物确认|确认此人物/.test(instruction)) {
    return "confirm_character";
  }
  if (/确认大纲|大纲确认|确认此大纲/.test(instruction)) {
    return "confirm_outline";
  }
  return "revise_or_start";
};

const runLocalSkill = (skillName, instruction, context) => {
  const state = context.storyBuilderState || createStoryState();
  if (skillName === "World_Design") {
    const concept = state.concept || instruction;
    return `基于你的概念「${concept.slice(0, 80)}」，世界设定发生在一座被环形风暴包围的海上巨城。城内以“记忆能源”维持文明运转，阶层按照可贡献记忆价值划分。核心矛盾是：维持秩序必须持续掠夺底层记忆，而停止掠夺会让整座城市断能坠海。视觉奇观包括倒悬轨道、发光潮汐、漂浮档案塔，整体风格兼具末世工业与霓虹史诗感。`;
  }
  if (skillName === "Character_Design") {
    return `主角名叫“沈岚”，27岁，职业是记忆缉补师，负责修复被篡改的公共记忆。她极度理性、行动果断，但缺点是控制欲强且很难信任他人。表层目标是救出被系统抹除身份的弟弟，深层需求是承认自己并非只能靠冷酷生存。她的成长弧光将从“只保护自己人”走向“愿意为陌生人承担代价”。`;
  }
  if (skillName === "Outline_1000") {
    return "激励事件：沈岚在例行修复中发现一段被封存的“城市坠海预演”记忆，证据指向议会高层。第二幕发展：她与一名被通缉的工程师联手潜入潮汐反应堆，接连遭遇追捕、伪证和盟友背叛。中点转折：沈岚确认弟弟并未失踪，而是被改造成维稳系统的核心记忆节点。低谷：工程师被捕，反应堆权限被锁，沈岚被全城通缉。高潮：她在年度公审直播中公开上传原始记忆链，迫使城市居民亲眼看到真相，议会内部当场分裂。结局：巨城进入短期停摆，底层获得迁移窗口，沈岚失去部分自我记忆救出弟弟，为续作埋下“谁在重写新秩序”的悬念。";
  }
  if (skillName === "Trailer_Script") {
    return [
      "**预告片剧本：《潮汐记忆》**",
      "**总时长：** 约2分钟",
      "",
      "**场景 1**",
      "[画面] 风暴夜，倒悬轨道划过海上巨城，沈岚在警报中冲入档案塔。",
      "[音频] 低频心跳鼓点 + 女声旁白“这座城，靠偷走我们的记忆活着。”",
      "[节奏] 慢起，压迫感建立。",
      "",
      "**场景 2**",
      "[画面] 追逐、爆破、审讯交叉剪辑，弟弟影像一闪而过。",
      "[音频] 弦乐急促上扬，台词“你救他，就会毁掉整座城。”",
      "[节奏] 快切，冲突连续升级。",
      "",
      "**场景 3**",
      "[画面] 公审大厅全息屏炸亮，沈岚上传原始记忆，全城静止后失控。",
      "[音频] 音乐骤停后爆发合唱，情绪爆点台词“真相不该只属于上层。”",
      "[节奏] 峰值爆发，情感与视觉双高潮。",
      "",
      "**结尾卡点：**",
      "[最终画面 + 标题 + 上映信息] 黑屏只留一句：“当记忆可以被定价，你还剩下谁？”"
    ].join("\n");
  }
  if (skillName === "User_Confirmation") {
    if (state.step <= 0) {
      return "请回复“确认世界观”或提出修改意见。";
    }
    if (state.step === 1) {
      return "请回复“确认人物”或提出修改意见。";
    }
    if (state.step === 2) {
      return "请回复“确认大纲”或提出修改意见。";
    }
    return "四步已完成，可继续提出局部优化意见。";
  }
  return "";
};

const callOrchestratorApi = async (instruction, context, recordId, fallbackTitle) => {
  const payload = {
    model: "gemini-3-pro",
    mode: "function_calling",
    systemPrompt: buildSystemPrompt(),
    skillTree,
    instruction,
    context
  };
  const data = await requestJson(runtimeConfig.ORCHESTRATOR_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return normalizeRecord({
    id: recordId,
    title: data.title || fallbackTitle,
    type: data.type,
    userMessage: instruction,
    aiMessage: data.reply,
    pinned: false,
    updatedAt: Date.now(),
    hook: data.hook,
    persona: data.persona,
    naming: data.naming
  });
};

const callFreeChatApi = async (instruction, recordId, fallbackTitle, currentRecord, sessionCache) => {
  const rawMessages = Array.isArray(currentRecord?.messages) ? currentRecord.messages : [];
  const restrictedAssistantLinePattern =
    /(【Step\s*\d|确认世界观|确认人物|确认大纲|世界观草案|人物设定草案|故事大纲（1000字内）|2分钟预告片|下一步：请回复|四步已完成|阶段化构建)/;
  const sanitizeMemoryText = (text) => {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line)
      .filter((line) => !restrictedAssistantLinePattern.test(line))
      .map((line) => line.replace(/^#{1,6}\s*/, "").trim())
      .filter((line) => line && !/^[-*_]{3,}$/.test(line));
    return lines.join("\n").trim();
  };
  const sanitizeRestrictedAssistantContent = (text) => {
    const lines = String(text || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !restrictedAssistantLinePattern.test(line));
    return lines.join("\n").trim();
  };
  const normalizedHistory = rawMessages
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const role = item.role === "ai" ? "assistant" : "user";
      const rawContent = typeof item.content === "string" ? item.content.trim() : "";
      const content = role === "assistant" ? sanitizeRestrictedAssistantContent(rawContent) : rawContent;
      return { role, content };
    })
    .filter((item) => {
      if (!item.content || item.content === "暂无") {
        return false;
      }
      return true;
    });
  const dedupedHistory =
    normalizedHistory.length > 0 &&
    normalizedHistory[normalizedHistory.length - 1].role === "user" &&
    normalizedHistory[normalizedHistory.length - 1].content === instruction
      ? normalizedHistory.slice(0, -1)
      : normalizedHistory;
  const history = dedupedHistory.length <= 20 ? dedupedHistory : [...dedupedHistory.slice(0, 2), ...dedupedHistory.slice(-18)];
  const memoryState = normalizeStoryState(sessionCache || {});
  const memory = {
    concept: sanitizeMemoryText(memoryState.concept || ""),
    world: sanitizeMemoryText(memoryState.world || ""),
    character: sanitizeMemoryText(memoryState.character || ""),
    outline: sanitizeMemoryText(memoryState.outline || "")
  };
  const data = await requestJson(runtimeConfig.CHAT_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: instruction, unrestricted: true, history, memory })
  });
  return normalizeRecord({
    id: recordId,
    title: fallbackTitle,
    type: currentRecord?.type || "normal",
    userMessage: instruction,
    aiMessage: typeof data.reply === "string" ? data.reply : "暂无回复",
    pinned: Boolean(currentRecord?.pinned),
    updatedAt: Date.now(),
    hook: currentRecord?.hook || "自由对话",
    persona: currentRecord?.persona || "已暂时去掉skill以及Agent限制",
    naming: currentRecord?.naming || "HS-故事名-E01-S01-01"
  });
};

const runStoryWorkflow = async (instruction, useBypassMode = false) => {
  const activeConversation = currentSessionId ? getConversationById(currentSessionId) : null;
  const sessionId = activeConversation?.id || `local-${Date.now()}`;
  const baseTitle = activeConversation?.title || `对话 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
  const sessionCache = getSessionCache(sessionId);
  if (useBypassMode) {
    return callFreeChatApi(instruction, sessionId, baseTitle, activeConversation, sessionCache);
  }
  const storyBuilderState = normalizeStoryState(sessionCache);
  const episodeNo = readEpisodeNo(instruction);
  const action = inferAction(instruction);
  const context = {
    episodeNo,
    cachedEpisodes: Array.isArray(sessionCache.cachedEpisodes) ? sessionCache.cachedEpisodes.slice(-50) : [],
    storyBuilderState,
    model: "gemini-3-pro"
  };

  try {
    const apiRecord = await callOrchestratorApi(instruction, context, sessionId, baseTitle);
    if (apiRecord) {
      const remoteStep = action === "confirm_outline" ? 3 : action === "confirm_character" ? 2 : action === "confirm_world" ? 1 : storyBuilderState.step;
      const nextRemoteState = {
        step: remoteStep,
        concept: storyBuilderState.concept || instruction,
        world: storyBuilderState.world || apiRecord.aiMessage || "",
        character: remoteStep >= 2 ? (storyBuilderState.character || apiRecord.aiMessage) : "",
        outline: remoteStep >= 3 ? (storyBuilderState.outline || apiRecord.aiMessage) : ""
      };
      saveSessionCache(sessionId, {
        cachedEpisodes: [...context.cachedEpisodes, { episodeNo, naming: apiRecord.naming, hook: apiRecord.hook }].slice(-50),
        storyBuilderState: nextRemoteState,
        updatedAt: Date.now()
      });
      return apiRecord;
    }
  } catch {
  }

  const currentStep = storyBuilderState.step;
  const localStep =
    action === "confirm_outline"
      ? 4
      : action === "confirm_character"
        ? 3
        : action === "confirm_world"
          ? 2
          : currentStep <= 0
            ? 1
            : currentStep === 1
              ? 2
              : currentStep === 2
                ? 3
                : 4;
  const localState = {
    step: storyBuilderState.step,
    concept: storyBuilderState.concept || instruction,
    world: storyBuilderState.world,
    character: storyBuilderState.character,
    outline: storyBuilderState.outline
  };
  if (localStep === 1) {
    localState.step = 0;
  }
  if (localStep === 2) {
    localState.step = 1;
  }
  if (localStep === 3) {
    localState.step = 2;
  }
  if (localStep === 4) {
    localState.step = 3;
  }

  const type = /手机|移动|竖屏/.test(instruction) ? "mobile" : "normal";
  const persona = "主角：有缺陷、有目标、有成长弧光。";
  const naming = formatSceneCode(readEpisodeNo(instruction), 1, 1);
  const title = activeConversation?.title || `${String(readEpisodeNo(instruction)).padStart(2, "0")}集-${instruction.slice(0, 10)}`;
  const worldDraft = runLocalSkill("World_Design", instruction, { ...context, storyBuilderState: localState });
  const characterDraft = runLocalSkill("Character_Design", instruction, { ...context, storyBuilderState: localState });
  const outlineDraft = runLocalSkill("Outline_1000", instruction, { ...context, storyBuilderState: localState });
  const trailerDraft = runLocalSkill("Trailer_Script", instruction, { ...context, storyBuilderState: localState });
  const confirmHint = runLocalSkill("User_Confirmation", instruction, { ...context, storyBuilderState: localState });
  if (localStep === 2) {
    localState.world = worldDraft;
  }
  if (localStep === 3) {
    localState.character = characterDraft;
  }
  if (localStep === 4) {
    localState.outline = outlineDraft;
  }

  const aiMessage =
    localStep === 1
      ? [
          "【Step 1 / 世界观草案】",
          worldDraft,
          "",
          "下一步：请回复“确认世界观”或直接给出修改意见。",
          confirmHint
        ].join("\n")
      : localStep === 2
        ? [
            "【Step 2 / 人物设定草案】",
            characterDraft,
            "",
            "下一步：请回复“确认人物”或给出人物修改意见。"
          ].join("\n")
        : localStep === 3
          ? [
              "【Step 3 / 故事大纲（1000字内）】",
              outlineDraft,
              "",
              "下一步：请回复“确认大纲”或给出大纲修改意见。"
            ].join("\n")
          : [
              "【Step 4 / 2分钟预告片脚本草案】",
              trailerDraft,
              "",
              "如需迭代，请指出要强化的情绪爆点或画面段落。"
            ].join("\n");

  const nextCache = {
    cachedEpisodes: [...context.cachedEpisodes, { episodeNo, naming, hook: "阶段化构建" }].slice(-50),
    storyBuilderState: localState,
    updatedAt: Date.now()
  };
  saveSessionCache(sessionId, nextCache);

  return normalizeRecord({
    id: sessionId,
    title,
    type,
    userMessage: instruction,
    aiMessage,
    pinned: false,
    updatedAt: Date.now(),
    hook: localStep === 1 ? "世界观已生成草案" : localStep === 2 ? "人物草案已生成" : localStep === 3 ? "大纲草案已生成" : "预告片草案已生成",
    persona,
    naming
  });
};

const removeHistoryMenuPortal = () => {
  if (historyMenuPortal instanceof HTMLDivElement) {
    historyMenuPortal.remove();
  }
  historyMenuPortal = null;
};

const closeHistoryMenu = () => {
  openedMenuId = "";
  removeHistoryMenuPortal();
};

const refreshPanels = () => {
  ensureCurrentConversation();
  renderHistory();
  const current = getConversationById(currentSessionId);
  renderCurrentConversation(current);
  updateAssetLibrary(current);
};

const openConversation = (id) => {
  currentSessionId = id;
  closeHistoryMenu();
  refreshPanels();
  setStatus("已切换到该会话");
};

const createNewConversation = () => {
  const timestamp = Date.now();
  const title = `新对话 ${new Date(timestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
  const record = normalizeRecord({
    id: `local-${timestamp}`,
    title,
    type: "normal",
    userMessage: "",
    aiMessage: "",
    pinned: false,
    updatedAt: timestamp,
    hook: "",
    persona: "",
    naming: "HS-故事名-E01-S01-01"
  });
  if (!record) {
    return;
  }
  upsertConversation(record);
  saveSessionCache(record.id, createEmptySessionCache());
  currentSessionId = record.id;
  closeHistoryMenu();
  refreshPanels();
  if (chatInput instanceof HTMLTextAreaElement) {
    chatInput.value = "";
    chatInput.style.height = "56px";
    chatInput.focus();
  }
  setStatus("已创建新对话");
};

const resetCurrentSessionContext = () => {
  if (!currentSessionId) {
    setStatus("请先选择会话");
    return;
  }
  saveSessionCache(currentSessionId, createEmptySessionCache());
  setStatus("已重置当前会话上下文");
  if (chatInput instanceof HTMLTextAreaElement) {
    chatInput.focus();
  }
};

const togglePinConversation = async (id) => {
  const target = getConversationById(id);
  if (!target) {
    return;
  }
  const nextPinned = !target.pinned;
  target.pinned = nextPinned;
  target.updatedAt = Date.now();
  conversations = sortConversations(conversations);
  saveConversations();
  try {
    await requestJson(`${runtimeConfig.CONVERSATIONS_API_URL}/${id}/pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: nextPinned })
    });
  } catch {
  }
  refreshPanels();
  setStatus(nextPinned ? "已置顶" : "已取消置顶");
};

const renameConversation = async (id) => {
  const target = getConversationById(id);
  if (!target) {
    return;
  }
  const title = window.prompt("请输入新的对话标题", target.title)?.trim();
  if (!title) {
    return;
  }
  try {
    await requestJson(`${runtimeConfig.CONVERSATIONS_API_URL}/${id}/rename`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title })
    });
    await refreshHistoryFromApi();
  } catch {
    target.title = title;
    target.updatedAt = Date.now();
    conversations = sortConversations(conversations);
    saveConversations();
  }
  refreshPanels();
  setStatus("标题已更新");
};

const reportConversation = async (id) => {
  const reason = window.prompt("请输入举报原因")?.trim();
  if (!reason) {
    return;
  }
  try {
    await requestJson(`${runtimeConfig.CONVERSATIONS_API_URL}/${id}/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason })
    });
  } catch {
  }
  setStatus("举报已提交");
};

const deleteConversation = async (id) => {
  const target = getConversationById(id);
  if (!target) {
    return;
  }
  if (!window.confirm(`确认删除「${target.title}」吗？此操作不可恢复。`)) {
    return;
  }
  const removeLocalConversation = () => {
    conversations = conversations.filter((item) => item.id !== id);
    saveConversations();
    removeSessionCache(id);
  };
  try {
    await requestJson(`${runtimeConfig.CONVERSATIONS_API_URL}/${id}/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true })
    });
    removeLocalConversation();
    await refreshHistoryFromApi();
  } catch {
    removeLocalConversation();
  }
  if (currentSessionId === id) {
    currentSessionId = "";
  }
  refreshPanels();
  setStatus("对话已删除");
};

const createHistoryMenu = (conversation) => {
  const menu = document.createElement("div");
  menu.className = "history-menu";

  const pinButton = document.createElement("button");
  pinButton.type = "button";
  pinButton.className = "history-menu__item";
  pinButton.textContent = conversation.pinned ? "取消置顶" : "置顶";
  pinButton.addEventListener("click", async (event) => {
    event.stopPropagation();
    closeHistoryMenu();
    await togglePinConversation(conversation.id);
  });

  const shareButton = document.createElement("button");
  shareButton.type = "button";
  shareButton.className = "history-menu__item is-disabled";
  shareButton.textContent = "分享";
  shareButton.disabled = true;

  const renameButton = document.createElement("button");
  renameButton.type = "button";
  renameButton.className = "history-menu__item";
  renameButton.textContent = "重命名";
  renameButton.addEventListener("click", async (event) => {
    event.stopPropagation();
    closeHistoryMenu();
    await renameConversation(conversation.id);
  });

  const reportButton = document.createElement("button");
  reportButton.type = "button";
  reportButton.className = "history-menu__item";
  reportButton.textContent = "举报";
  reportButton.addEventListener("click", async (event) => {
    event.stopPropagation();
    closeHistoryMenu();
    await reportConversation(conversation.id);
  });

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "history-menu__item is-danger";
  deleteButton.textContent = "删除";
  deleteButton.addEventListener("click", async (event) => {
    event.stopPropagation();
    closeHistoryMenu();
    await deleteConversation(conversation.id);
  });

  menu.append(pinButton, shareButton, renameButton, reportButton, deleteButton);
  return menu;
};

const openHistoryMenu = (conversation, anchorButton) => {
  const anchorRect = anchorButton.getBoundingClientRect();
  const shouldClose = openedMenuId === conversation.id && historyMenuPortal;
  closeHistoryMenu();
  if (shouldClose) {
    renderHistory();
    return;
  }

  openedMenuId = conversation.id;
  renderHistory();

  const menu = createHistoryMenu(conversation);
  menu.classList.add("history-menu--portal");
  menu.style.display = "grid";
  menu.style.position = "fixed";
  menu.style.top = "0px";
  menu.style.left = "0px";
  document.body.appendChild(menu);

  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const nextLeft = Math.max(anchorRect.right + 6, margin);
  const preferTop = anchorRect.bottom + 6;
  const maxTop = window.innerHeight - menuRect.height - margin;
  const nextTop = Math.min(Math.max(preferTop, margin), Math.max(maxTop, margin));

  menu.style.left = `${nextLeft}px`;
  menu.style.top = `${nextTop}px`;
  historyMenuPortal = menu;
};

function renderHistory() {
  if (!(historyList instanceof HTMLDivElement)) {
    return;
  }

  historyList.innerHTML = "";
  const sorted = sortConversations(conversations);
  sorted.forEach((item) => {
    const row = document.createElement("div");
    row.className = "history-row";
    if (item.id === currentSessionId) {
      row.classList.add("is-active");
    }
    if (item.id === openedMenuId) {
      row.classList.add("is-menu-open");
    }

    const entry = document.createElement("button");
    entry.type = "button";
    entry.className = "history-entry";
    entry.addEventListener("click", () => openConversation(item.id));

    const icon = document.createElement("span");
    icon.className = "history-entry__icon";
    icon.textContent = item.type === "mobile" ? "📱" : "💬";

    const title = document.createElement("span");
    title.className = "history-entry__title";
    title.textContent = item.title;
    entry.append(icon, title);

    const actions = document.createElement("div");
    actions.className = "history-actions";

    const moreButton = document.createElement("button");
    moreButton.type = "button";
    moreButton.className = "history-more";
    moreButton.textContent = "...";
    moreButton.addEventListener("click", (event) => {
      event.stopPropagation();
      openHistoryMenu(item, moreButton);
    });

    actions.append(moreButton);
    row.append(entry, actions);
    historyList.appendChild(row);
  });
}

const upsertConversation = (record) => {
  conversations = sortConversations([record, ...conversations.filter((item) => item.id !== record.id)]).slice(0, 100);
  saveConversations();
};

const mergeConversationTurn = (incomingRecord, userText, appendUser = true) => {
  const current = getConversationById(incomingRecord.id);
  const historyMessages = Array.isArray(current?.messages) ? current.messages : [];
  const nextMessages = [...historyMessages];
  if (appendUser) {
    nextMessages.push({ role: "user", content: userText });
  }
  nextMessages.push({ role: "ai", content: incomingRecord.aiMessage || "暂无" });
  return normalizeRecord({
    ...current,
    ...incomingRecord,
    userMessage: userText,
    aiMessage: incomingRecord.aiMessage || "",
    messages: nextMessages,
    updatedAt: Date.now()
  });
};

const syncAgentToggleButton = () => {
  if (!(agentToggleButton instanceof HTMLButtonElement)) {
    return;
  }
  agentToggleButton.classList.toggle("is-active", bypassAgentLimits);
  agentToggleButton.setAttribute("aria-pressed", bypassAgentLimits ? "true" : "false");
  const textNode = agentToggleButton.querySelector(".agent-toggle-button__text");
  if (textNode instanceof HTMLSpanElement) {
    textNode.textContent = bypassAgentLimits ? "自由模式" : "受限模式";
  }
};

const syncModeIndicator = () => {
  if (!(modeIndicator instanceof HTMLParagraphElement)) {
    return;
  }
  modeIndicator.textContent = bypassAgentLimits ? "当前模式：自由对话（已去掉skill以及Agent限制）" : "当前模式：受限构建（启用skill以及Agent限制）";
};

const downloadCurrentConversationAsWord = () => {
  const current = currentSessionId ? getConversationById(currentSessionId) : null;
  if (!current) {
    setStatus("暂无可下载的对话");
    return;
  }
  const messages = Array.isArray(current.messages)
    ? current.messages
    : [
        { role: "user", content: current.userMessage || "" },
        { role: "ai", content: current.aiMessage || "" }
      ];
  const validMessages = messages.filter((item) => item && typeof item === "object" && String(item.content || "").trim());
  if (validMessages.length === 0) {
    setStatus("当前对话为空，无法下载");
    return;
  }
  const contentHtml = validMessages
    .map((item) => {
      const roleName = item.role === "ai" ? "AI 输出" : "用户需求";
      return `<h3>${encodeHtml(roleName)}</h3><p>${encodeHtml(item.content).replace(/\r?\n/g, "<br/>")}</p>`;
    })
    .join("");
  const title = current.title || "对话";
  const safeTitle = title.replace(/[\\/:*?"<>|]/g, "_");
  const html = `<!doctype html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>${encodeHtml(title)}</title><style>body{font-family:'Microsoft YaHei',sans-serif;padding:20px;color:#111827}h1{font-size:20px;margin:0 0 8px}h3{font-size:14px;margin:18px 0 8px;color:#334155}p{font-size:13px;line-height:1.7;margin:0;border:1px solid #d1d5db;border-radius:8px;padding:10px 12px}</style></head><body><h1>${encodeHtml(title)}</h1>${contentHtml}</body></html>`;
  const blob = new Blob([`\ufeff${html}`], { type: "application/msword;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeTitle}.doc`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  setStatus("已下载Word文件");
};

const sendMessage = async () => {
  if (!(chatInput instanceof HTMLTextAreaElement)) {
    return;
  }
  const text = chatInput.value.trim();
  if (!text) {
    setStatus("请输入需求后再发送");
    return;
  }

  if (!currentSessionId || !getConversationById(currentSessionId)) {
    createNewConversation();
  }

  const current = getConversationById(currentSessionId);
  if (current) {
    const optimistic = normalizeRecord({
      ...current,
      userMessage: text,
      messages: [...(Array.isArray(current.messages) ? current.messages : []), { role: "user", content: text }],
      updatedAt: Date.now()
    });
    if (optimistic) {
      upsertConversation(optimistic);
      currentSessionId = optimistic.id;
      refreshPanels();
    }
  }

  chatInput.value = "";
  chatInput.style.height = "56px";
  localStorage.removeItem(draftStorageKey);
  chatInput.focus();

  setStatus("StoryBuilder 正在分步构建...");
  if (sendButton instanceof HTMLButtonElement) {
    sendButton.disabled = true;
  }

  try {
    const record = await runStoryWorkflow(text, bypassAgentLimits);
    if (record) {
      const merged = mergeConversationTurn(record, text, false);
      if (merged) {
        upsertConversation(merged);
        currentSessionId = merged.id;
      }
      refreshPanels();
    }
    setStatus("已生成分步构建结果");
  } catch {
    setStatus("生成失败，请重试");
  } finally {
    if (sendButton instanceof HTMLButtonElement) {
      sendButton.disabled = false;
    }
  }
};

const mountTags = () => {
  if (!(tagList instanceof HTMLDivElement) || !(chatInput instanceof HTMLTextAreaElement)) {
    return;
  }
  tags.forEach((text) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag-item";
    button.textContent = text;
    button.addEventListener("click", () => {
      chatInput.value = text;
      chatInput.focus();
      chatInput.dispatchEvent(new Event("input"));
      setStatus("已填入推荐指令");
    });
    tagList.appendChild(button);
  });
};

const renderToolbar = () => {
  if (!(toolbar instanceof HTMLDivElement)) {
    return;
  }
  tools.forEach((tool) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool-button";
    button.dataset.tool = tool.key;
    button.innerHTML = `<span>${tool.icon}</span><span>${tool.label}</span>`;
    button.addEventListener("click", () => {
      if (tool.key === "draft" && chatInput instanceof HTMLTextAreaElement) {
        if (chatInput.value.trim()) {
          localStorage.setItem(draftStorageKey, chatInput.value);
          setStatus("草稿已保存");
        } else {
          const draft = localStorage.getItem(draftStorageKey) || "";
          if (draft) {
            chatInput.value = draft;
            chatInput.dispatchEvent(new Event("input"));
            setStatus("已载入草稿");
          } else {
            setStatus("暂无草稿内容");
          }
        }
        return;
      }
      activeTool = activeTool === tool.key ? "" : tool.key;
      document.querySelectorAll(".tool-button").forEach((el) => {
        const isActive = el instanceof HTMLButtonElement && el.dataset.tool === activeTool;
        el.classList.toggle("is-active", isActive);
      });
      setStatus(`${tool.label} 已触发`);
    });
    toolbar.appendChild(button);
  });
};

const bindEvents = () => {
  if (chatInput instanceof HTMLTextAreaElement) {
    chatInput.addEventListener("input", () => {
      chatInput.style.height = "56px";
      chatInput.style.height = `${Math.min(chatInput.scrollHeight, 210)}px`;
    });
    chatInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void sendMessage();
      }
    });
  }

  if (sendButton instanceof HTMLButtonElement) {
    sendButton.addEventListener("click", () => {
      void sendMessage();
    });
  }

  if (profileButton instanceof HTMLButtonElement) {
    profileButton.addEventListener("click", () => setStatus("已打开个人中心 / 设置"));
  }
  if (newDialogButton instanceof HTMLButtonElement) {
    newDialogButton.addEventListener("click", () => {
      createNewConversation();
    });
  }
  if (exportWordButton instanceof HTMLButtonElement) {
    exportWordButton.addEventListener("click", () => {
      downloadCurrentConversationAsWord();
    });
  }
  if (resetContextButton instanceof HTMLButtonElement) {
    resetContextButton.addEventListener("click", () => {
      resetCurrentSessionContext();
    });
  }
  if (agentToggleButton instanceof HTMLButtonElement) {
    syncAgentToggleButton();
    syncModeIndicator();
    agentToggleButton.addEventListener("click", () => {
      bypassAgentLimits = !bypassAgentLimits;
      localStorage.setItem(agentBypassStorageKey, bypassAgentLimits ? "1" : "0");
      syncAgentToggleButton();
      syncModeIndicator();
      setStatus(bypassAgentLimits ? "已去掉skill以及Agent限制，后续将走自由对话" : "已恢复skill以及Agent限制");
    });
  }
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    if (!event.target.closest(".history-row") && !event.target.closest(".history-menu--portal")) {
      closeHistoryMenu();
      renderHistory();
    }
  });
  window.addEventListener("resize", () => {
    if (openedMenuId) {
      closeHistoryMenu();
      renderHistory();
    }
  });
  window.addEventListener(
    "scroll",
    () => {
      if (openedMenuId) {
        closeHistoryMenu();
        renderHistory();
      }
    },
    true
  );
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      createNewConversation();
      return;
    }
    if (event.key === "Escape" && openedMenuId) {
      closeHistoryMenu();
      renderHistory();
    }
  });
};

const initialize = async () => {
  await loadRuntimeConfig();
  conversations = loadConversations();
  if (conversations.length === 0) {
    conversations = sortConversations(seedConversations.map(normalizeRecord).filter(Boolean));
    saveConversations();
  }
  ensureCurrentConversation();
  refreshPanels();

  const synced = await refreshHistoryFromApi();
  if (synced) {
    refreshPanels();
  }
  setStatus(runtimeConfig.hasGeminiKey ? "已检测到 Gemini 主密钥配置" : "当前为本地编排模式，可接入 Gemini 3 Pro");
};

mountTags();
renderToolbar();
bindEvents();
void initialize();
