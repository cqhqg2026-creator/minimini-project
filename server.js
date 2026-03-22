const fs = require("fs");
const path = require("path");
const http = require("http");
const { URL } = require("url");

const rootDir = __dirname;
const port = Number(process.env.PORT || 5500);

const parseEnvText = (text) => {
  const result = {};
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .forEach((line) => {
      const eqIndex = line.indexOf("=");
      if (eqIndex <= 0) {
        return;
      }
      const key = line.slice(0, eqIndex).trim();
      const raw = line.slice(eqIndex + 1).trim();
      const value = raw.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
      result[key] = value;
    });
  return result;
};

const loadEnvFile = () => {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }
  const text = fs.readFileSync(envPath, "utf8");
  const parsed = parseEnvText(text);
  Object.entries(parsed).forEach(([key, value]) => {
    if (!process.env[key]) {
      process.env[key] = value;
    }
  });
};

const sendJson = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*"
  });
  res.end(body);
};

const mimeMap = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const safePath = (pathname) => {
  const decoded = decodeURIComponent(pathname);
  const noQuery = decoded.split("?")[0];
  const normalized = path.normalize(noQuery).replace(/^(\.\.(\/|\\|$))+/, "");
  return path.join(rootDir, normalized);
};

const sanitizeConfigValue = (value) => {
  if (!value) {
    return "";
  }
  return String(value).trim().replace(/[`'"]/g, "");
};

const joinEndpoint = (baseUrl, subPath) => {
  const base = sanitizeConfigValue(baseUrl).replace(/\/+$/, "");
  const pathPart = `/${sanitizeConfigValue(subPath).replace(/^\/+/, "")}`;
  return `${base}${pathPart}`;
};

const parseJsonBody = async (req) => {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1_000_000) {
      throw new Error("payload_too_large");
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) {
    return {};
  }
  return JSON.parse(text);
};

const unwrapContent = (content) => {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item && typeof item.text === "string") {
          return item.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
};

const tryParseJsonFromText = (text) => {
  if (!text) {
    return null;
  }
  const trimmed = text.trim();
  const direct = (() => {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  })();
  if (direct && typeof direct === "object") {
    return direct;
  }
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    try {
      const parsed = JSON.parse(fencedMatch[1]);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
    }
  }
  const objectMatch = trimmed.match(/\{[\s\S]*\}/);
  if (objectMatch?.[0]) {
    try {
      const parsed = JSON.parse(objectMatch[0]);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
    }
  }
  return null;
};

const namingPattern = /^HS-.+-E\d{2}-S\d{2}-\d{2}$/;

const extractEpisodeNo = (instruction) => {
  const match = String(instruction || "").match(/第\s*(\d+)\s*集/);
  return match ? Number(match[1]) : 1;
};

const buildDefaultNaming = (instruction) => {
  const episode = String(extractEpisodeNo(instruction)).padStart(2, "0");
  return `HS-故事名-E${episode}-S01-01`;
};

const toSafeText = (value, fallback = "") => {
  if (typeof value === "string") {
    const text = value.trim();
    return text || fallback;
  }
  if (value === null || value === undefined) {
    return fallback;
  }
  const text = String(value).trim();
  return text || fallback;
};

const sanitizeLegacyTerms = (text) => {
  return String(text || "");
};

const normalizeOrchestrateResponse = ({ parsed, raw, instruction }) => {
  const source = parsed && typeof parsed === "object" ? parsed : {};
  const rawText = toSafeText(raw, "暂未生成内容");
  const expectedEpisode = extractEpisodeNo(instruction);

  const title = sanitizeLegacyTerms(toSafeText(source.title, "电影故事构建结果"));
  const type = source.type === "mobile" ? "mobile" : "normal";
  const hook = sanitizeLegacyTerms(toSafeText(source.hook, "阶段草案已生成，请查看正文。"));
  const persona = sanitizeLegacyTerms(toSafeText(source.persona, "角色设定待确认。"));
  const reply = sanitizeLegacyTerms(toSafeText(source.reply, rawText));

  const incomingNaming = sanitizeLegacyTerms(toSafeText(source.naming, "")).replace(/^HS-电影故事-/, "HS-故事名-");
  let naming = namingPattern.test(incomingNaming) ? incomingNaming : buildDefaultNaming(instruction);
  const namingEpisodeMatch = naming.match(/-E(\d{2})-/);
  if (namingEpisodeMatch) {
    const namingEpisode = Number(namingEpisodeMatch[1]);
    if (Number.isFinite(expectedEpisode) && expectedEpisode > 0 && namingEpisode !== expectedEpisode) {
      naming = buildDefaultNaming(instruction);
    }
  }

  return { title, type, hook, persona, naming, reply };
};

const callDirectorCompletions = async ({ messages, temperature }) => {
  const apiKey = sanitizeConfigValue(process.env.DIRECTOR_API_KEYS);
  const baseUrl = sanitizeConfigValue(process.env.DIRECTOR_BASE_URL);
  const modelName = sanitizeConfigValue(process.env.DIRECTOR_MODEL_NAME);
  const completionsPath = sanitizeConfigValue(process.env.DIRECTOR_COMPLETIONS_PATH) || "/v1/chat/completions";

  if (!apiKey || !baseUrl || !modelName) {
    throw new Error("director_not_configured");
  }

  const endpoint = joinEndpoint(baseUrl, completionsPath);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: modelName,
      messages,
      temperature: typeof temperature === "number" ? temperature : 0.7
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`upstream_${response.status}:${errorText.slice(0, 300)}`);
  }

  const data = await response.json();
  const text = unwrapContent(data?.choices?.[0]?.message?.content);
  if (!text) {
    throw new Error("empty_upstream_content");
  }
  return text;
};

loadEnvFile();

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || "/", `http://${req.headers.host}`);
  const { pathname } = requestUrl;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
    });
    res.end();
    return;
  }

  if (pathname === "/api/runtime-config" && req.method === "GET") {
    sendJson(res, 200, {
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY_MAIN),
      hasSearchKey: Boolean(process.env.SEARCH_AGENT_KEY),
      hasVectorKey: Boolean(process.env.VECTOR_DB_KEY),
      hasDirectorKey: Boolean(process.env.DIRECTOR_API_KEYS),
      DIRECTOR_BASE_URL: process.env.DIRECTOR_BASE_URL || "",
      DIRECTOR_MODEL_NAME: process.env.DIRECTOR_MODEL_NAME || "",
      DIRECTOR_COMPLETIONS_PATH: process.env.DIRECTOR_COMPLETIONS_PATH || "/v1/chat/completions",
      CHAT_API_URL: "/api/chat",
      ORCHESTRATOR_API_URL: "/api/story/orchestrate",
      CONVERSATIONS_API_URL: "/api/conversations"
    });
    return;
  }

  if (pathname === "/api/chat" && req.method === "POST") {
    try {
      const body = await parseJsonBody(req);
      const userMessage = typeof body.message === "string" ? body.message.trim() : "";
      const unrestricted = body?.unrestricted === true;
      const history = Array.isArray(body?.history)
        ? body.history
            .filter((item) => item && typeof item === "object")
            .map((item) => ({
              role: item.role === "assistant" ? "assistant" : "user",
              content: String(item.content || "").trim()
            }))
            .filter((item) => item.content)
        : [];
      const boundedHistory = history.length <= 20 ? history : [...history.slice(0, 2), ...history.slice(-18)];
      const memory = body?.memory && typeof body.memory === "object" ? body.memory : {};
      const memoryText = ["concept", "world", "character", "outline"]
        .map((key) => (typeof memory[key] === "string" ? memory[key].trim() : ""))
        .filter(Boolean)
        .join("\n");
      if (!userMessage) {
        sendJson(res, 400, { error: "message_required" });
        return;
      }

      const messages = unrestricted
        ? [
            ...(memoryText ? [{ role: "user", content: `以下是同会话已确认设定，仅供参考：\n${memoryText}` }] : []),
            ...boundedHistory,
            { role: "user", content: userMessage }
          ]
        : [
            {
              role: "system",
              content: "你是短剧写作助手，请用中文简洁回答。"
            },
            {
              role: "user",
              content: userMessage
            }
          ];

      const reply = await callDirectorCompletions({
        messages,
        temperature: 0.8
      });

      sendJson(res, 200, { reply });
    } catch (error) {
      sendJson(res, 502, {
        error: "chat_failed",
        message: String(error.message || error)
      });
    }
    return;
  }

  if (pathname === "/api/story/orchestrate" && req.method === "POST") {
    try {
      const body = await parseJsonBody(req);
      const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
      const systemPrompt = typeof body.systemPrompt === "string" ? body.systemPrompt.trim() : "";
      const contextText = body.context ? JSON.stringify(body.context) : "{}";

      if (!instruction) {
        sendJson(res, 400, { error: "instruction_required" });
        return;
      }

      const mergedSystemPrompt = [
        systemPrompt || "你是 StoryBuilderAgent，分步构建电影故事。",
        "严格输出 JSON，字段必须包含：title,type,hook,persona,naming,reply。",
        "必须按顺序执行：世界观 -> 人物设定 -> 1000字内故事大纲 -> 2分钟预告片剧本。",
        "根据确认词推进：确认世界观->输出人物；确认人物->输出大纲；确认大纲->输出预告片。",
        "若未出现确认词，只输出当前步骤内容，并明确提示用户确认或提出修改。",
        "世界观需包含世界规则、核心矛盾、社会结构、视觉奇观；人物需包含姓名、年龄、职业、性格缺点、表层目标、深层需求、成长弧光；大纲需含激励事件、第二幕发展、中点转折、低谷、高潮、结局且1000字内；预告片需按开场铺垫、冲突升级、高潮爆点、悬念结尾组织，并包含画面、音频、节奏。",
        "禁止沿用任何旧项目名、旧角色模板名、旧日志标签与旧分段框架词。"
      ].join("\n");

      const raw = await callDirectorCompletions({
        messages: [
          { role: "system", content: mergedSystemPrompt },
          { role: "user", content: `用户需求：${instruction}\n上下文：${contextText}` }
        ],
        temperature: 0.7
      });

      const parsed = tryParseJsonFromText(raw);
      const normalized = normalizeOrchestrateResponse({ parsed, raw, instruction });
      sendJson(res, 200, normalized);
    } catch (error) {
      sendJson(res, 502, {
        error: "orchestrate_failed",
        message: String(error.message || error)
      });
    }
    return;
  }

  if (pathname.startsWith("/api/conversations")) {
    if (req.method === "GET") {
      sendJson(res, 200, { items: [] });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  let target = pathname === "/" ? "/index.html" : pathname;
  const filePath = safePath(target);
  if (!filePath.startsWith(rootDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = mimeMap[ext] || "application/octet-stream";
  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": content.length,
    "Access-Control-Allow-Origin": "*"
  });
  res.end(content);
});

server.listen(port, () => {
  process.stdout.write(`Server running at http://localhost:${port}\n`);
});
