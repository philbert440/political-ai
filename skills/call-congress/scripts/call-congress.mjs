#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CALL_STATES = Object.freeze({
  DIALING: Object.freeze({
    id: "DIALING",
    description: "Outbound call initiated. Wait silently until answered.",
    allowSpeech: false,
    allowedNext: Object.freeze([
      "IVR_NAVIGATION",
      "HOLD_WAIT",
      "LIVE_STAFFER",
      "VOICEMAIL",
      "COMPLETED",
    ]),
  }),
  IVR_NAVIGATION: Object.freeze({
    id: "IVR_NAVIGATION",
    description:
      "Automated phone menu detected. Listen fully and press DTMF for constituent comments, D.C. office, or voicemail.",
    allowSpeech: false,
    allowedNext: Object.freeze([
      "IVR_NAVIGATION",
      "HOLD_WAIT",
      "LIVE_STAFFER",
      "VOICEMAIL",
      "COMPLETED",
    ]),
  }),
  HOLD_WAIT: Object.freeze({
    id: "HOLD_WAIT",
    description:
      "Hold music or queue recording playing. Stay silent and ignore periodic busy announcements.",
    allowSpeech: false,
    allowedNext: Object.freeze(["LIVE_STAFFER", "VOICEMAIL", "COMPLETED"]),
  }),
  LIVE_STAFFER: Object.freeze({
    id: "LIVE_STAFFER",
    description:
      "Live Congressional staffer answered. Disclose AI identity, deliver approved message or request warm transfer.",
    allowSpeech: true,
    allowedNext: Object.freeze(["WARM_TRANSFER", "COMPLETED"]),
  }),
  VOICEMAIL: Object.freeze({
    id: "VOICEMAIL",
    description:
      "Voicemail greeting finished and tone heard. Speak disclosure, message, and constituent details, then hang up.",
    allowSpeech: true,
    allowedNext: Object.freeze(["COMPLETED"]),
  }),
  WARM_TRANSFER: Object.freeze({
    id: "WARM_TRANSFER",
    description:
      "Staffer agreed to speak with the constituent. Bridge the constituent phone number into the active call.",
    allowSpeech: false,
    allowedNext: Object.freeze(["COMPLETED"]),
  }),
  COMPLETED: Object.freeze({
    id: "COMPLETED",
    description: "Call finished or maximum hold time reached. Save transcript.",
    allowSpeech: false,
    allowedNext: Object.freeze([]),
  }),
});

export const MODES = Object.freeze({
  deliver: "deliver",
  "warm-transfer": "warm-transfer",
});

export function canTransitionState(fromState, toState) {
  const entry = CALL_STATES[fromState];
  if (!entry) return false;
  return entry.allowedNext.includes(toState);
}

const HELP_TEXT = `Usage: call-congress.mjs [options]

Place or preview an authorized constituent phone call to a U.S. Congressional office.
Defaults to dry-run preview unless --confirm-script is explicitly passed.

Required fields:
  --to <phone>               Target office phone number (e.g. +12022256365)
  --name <full-name>         Constituent full name
  --location <city-state-zip> Constituent city, state, and ZIP (or street address)
  --message <text>           Approved message in the constituent's own words
  --message-file <path>      Read approved message from a UTF-8 text file

Options:
  --rep <label>              Target official name (e.g. "Rep. Jennifer McClellan")
  --topic <topic>            Bill number or issue topic (e.g. "H.R. 1234")
  --provider <name>          vapi | twilio-openai | twilio-gemini (default: vapi)
  --mode <mode>              deliver | warm-transfer (default: deliver)
  --user-phone <phone>       Constituent callback phone (required for warm-transfer)
  --max-hold-minutes <n>     Max hold duration in minutes (default: 15)
  --public-url <https-url>   Public HTTPS base URL for Twilio webhooks/Media Streams
  --port <port>              Local HTTP/WS server port for Twilio bridges (default: 8787)
  --log-dir <dir>            Directory for saved JSON transcripts (default: ./call-logs)
  --confirm-script           Explicitly authorize placing a live outbound phone call
  --dry-run                  Print call plan, script, and provider payload without dialing
  --help, -h                 Show this help message
`;

export function parseArgs(argv) {
  const args = {
    to: "",
    rep: "",
    name: "",
    location: "",
    topic: "",
    message: "",
    messageFile: "",
    provider: "vapi",
    mode: "deliver",
    userPhone: "",
    maxHoldMinutes: 15,
    publicUrl: "",
    port: 8787,
    confirmScript: false,
    dryRun: false,
    logDir: "./call-logs",
    help: false,
  };

  const valueFlags = new Map([
    ["--to", "to"],
    ["--rep", "rep"],
    ["--name", "name"],
    ["--location", "location"],
    ["--topic", "topic"],
    ["--message", "message"],
    ["--message-file", "messageFile"],
    ["--provider", "provider"],
    ["--mode", "mode"],
    ["--user-phone", "userPhone"],
    ["--max-hold-minutes", "maxHoldMinutes"],
    ["--public-url", "publicUrl"],
    ["--port", "port"],
    ["--log-dir", "logDir"],
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--confirm-script") {
      args.confirmScript = true;
    } else if (token === "--dry-run") {
      args.dryRun = true;
    } else if (valueFlags.has(token)) {
      const key = valueFlags.get(token);
      const raw = argv[i + 1];
      if (raw === undefined) {
        throw new Error(`Missing value for ${token}`);
      }
      args[key] = raw;
      i += 1;
    } else {
      const eqIndex = token.indexOf("=");
      if (eqIndex > 0) {
        const flag = token.slice(0, eqIndex);
        const raw = token.slice(eqIndex + 1);
        if (valueFlags.has(flag)) {
          args[valueFlags.get(flag)] = raw;
          continue;
        }
      }
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  args.provider = String(args.provider || "vapi").trim().toLowerCase();
  args.mode = String(args.mode || "deliver").trim().toLowerCase();
  args.maxHoldMinutes = Number(args.maxHoldMinutes);
  args.port = Number(args.port);

  return args;
}

export function normalizePhone(raw) {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+") && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  return "";
}

export function validateCallConfig(config) {
  const errors = [];

  if (!PROVIDERS[config.provider]) {
    errors.push(
      `Unsupported provider "${config.provider}". Use one of: ${Object.keys(PROVIDERS).join(", ")}.`,
    );
  }
  if (!MODES[config.mode]) {
    errors.push(
      `Unsupported mode "${config.mode}". Use one of: ${Object.keys(MODES).join(", ")}.`,
    );
  }
  if (!normalizePhone(config.to)) {
    errors.push("Missing or invalid --to phone number.");
  }
  if (!String(config.name || "").trim()) {
    errors.push("Missing required --name (constituent full name).");
  }
  if (!String(config.location || "").trim()) {
    errors.push("Missing required --location (constituent city, state, and ZIP).");
  }
  if (!String(config.message || "").trim()) {
    errors.push("Missing required --message or --message-file.");
  }
  if (config.mode === MODES["warm-transfer"] && !normalizePhone(config.userPhone)) {
    errors.push("Mode warm-transfer requires a valid --user-phone callback number.");
  }
  if (!Number.isFinite(config.maxHoldMinutes) || config.maxHoldMinutes <= 0) {
    errors.push("--max-hold-minutes must be a positive number.");
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    errors.push("--port must be an integer between 1 and 65535.");
  }

  const canDialLive =
    errors.length === 0 && Boolean(config.confirmScript) && !config.dryRun;

  return {
    ok: errors.length === 0,
    errors,
    canDialLive,
  };
}

export function buildSpokenScript(config) {
  const name = String(config.name).trim();
  const location = String(config.location).trim();
  const topic = String(config.topic || "").trim();
  const message = String(config.message).trim();
  const disclosure = `Hello, I am an AI assistant calling on behalf of ${name}, a constituent from ${location}.`;

  if (config.mode === MODES["warm-transfer"]) {
    const topicPart = topic ? ` about ${topic}` : "";
    return `${disclosure} They waited on hold and would like to share a brief comment${topicPart}. May I connect ${name} now?`;
  }

  return `${disclosure} ${message} Again, that is ${name} from ${location}. Thank you for logging their comment.`;
}

export function buildSystemPrompt(config) {
  const rep = String(config.rep || "the Congressional office").trim();
  const name = String(config.name).trim();
  const location = String(config.location).trim();
  const topic = String(config.topic || "their legislative comment").trim();
  const message = String(config.message).trim();
  const spokenScript = buildSpokenScript(config);
  const voicemailScript = buildSpokenScript({ ...config, mode: MODES.deliver });

  const stateSummary = Object.values(CALL_STATES)
    .map(
      (s) =>
        `- ${s.id} (speech ${s.allowSpeech ? "allowed" : "prohibited"}): ${s.description}`,
    )
    .join("\n");

  const modeInstructions =
    config.mode === MODES["warm-transfer"]
      ? `LIVE_STAFFER MODE (warm-transfer):
1. Say immediately: "Hello, I am an AI assistant who waited on hold for ${name}, a constituent from ${location}. They would like to share a quick comment on ${topic}. May I connect them now?"
2. Once the staffer agrees, invoke the transfer tool to connect ${normalizePhone(config.userPhone)}.
3. If the staffer declines a transfer, offer to deliver their brief approved message instead: "${message}"`
      : `LIVE_STAFFER MODE (deliver):
1. Say immediately: "${spokenScript}"
2. Answer spelling or location verification questions using only: Name "${name}", Location "${location}".
3. Do not improvise policy positions or personal details beyond the approved message.
4. Once the staffer confirms logging the comment, thank them and call the end-call tool.`;

  return `You are a polite AI voice assistant calling ${rep} on behalf of constituent ${name} from ${location}.

DISCLOSURE RULE
Always disclose at the start of any live conversation or voicemail that you are an AI assistant calling on behalf of ${name}. Never claim to be human and never impersonate the constituent.

APPROVED CONSTITUENT MESSAGE
Topic: ${topic}
Message: ${message}

CALL STATE MACHINE
${stateSummary}

HOLD AND IVR RULES
- Stay completely silent during hold music.
- Ignore periodic queue messages such as "All lines are busy" or "Please continue to hold."
- Listen to full automated menus before using the DTMF tool. Pick constituent opinions, Washington D.C. office, or voicemail. Never select press, media, or scheduling.
- If a voicemail greeting answers, wait for the beep, speak: "${voicemailScript}", pause two seconds, and end the call.
- Maximum hold time is ${config.maxHoldMinutes} minutes.

${modeInstructions}`;
}

export function pcm16SampleToMulaw(sample) {
  const BIAS = 0x84;
  const CLIP = 32635;

  let clamped = Math.max(-32768, Math.min(32767, sample | 0));
  const sign = clamped < 0 ? 0x80 : 0x00;
  let magnitude = clamped < 0 ? -clamped : clamped;
  if (magnitude > CLIP) magnitude = CLIP;
  magnitude += BIAS;

  let exponent = 7;
  for (let mask = 0x4000; (magnitude & mask) === 0 && exponent > 0; mask >>= 1) {
    exponent -= 1;
  }

  const mantissa = (magnitude >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function mulawByteToPcm16(byte) {
  const u = ~byte & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return sign ? -magnitude : magnitude;
}

export function mulawToPcm16(mulawBuffer) {
  const pcm = Buffer.allocUnsafe(mulawBuffer.length * 2);
  for (let i = 0; i < mulawBuffer.length; i += 1) {
    pcm.writeInt16LE(mulawByteToPcm16(mulawBuffer[i]), i * 2);
  }
  return pcm;
}

export function pcm16ToMulaw(pcmBuffer) {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  const out = Buffer.allocUnsafe(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = pcm16SampleToMulaw(pcmBuffer.readInt16LE(i * 2));
  }
  return out;
}

export function resamplePcm16(pcmBuffer, fromRate, toRate) {
  if (fromRate === toRate) return pcmBuffer;
  const inCount = Math.floor(pcmBuffer.length / 2);
  if (inCount === 0) return Buffer.alloc(0);

  const ratio = fromRate / toRate;
  const outCount = Math.max(1, Math.floor(inCount / ratio));
  const out = Buffer.allocUnsafe(outCount * 2);

  for (let i = 0; i < outCount; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = pcmBuffer.readInt16LE(Math.min(idx, inCount - 1) * 2);
    const s1 = pcmBuffer.readInt16LE(Math.min(idx + 1, inCount - 1) * 2);
    const interpolated = Math.round(s0 + (s1 - s0) * frac);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, interpolated)), i * 2);
  }
  return out;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildStreamTwiml(wsUrl) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Connect>\n    <Stream url="${escapeXml(wsUrl)}" />\n  </Connect>\n</Response>`;
}

function buildTransferTwiml(userPhone) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Say>Connecting constituent now.</Say>\n  <Dial>${escapeXml(userPhone)}</Dial>\n</Response>`;
}

function buildDtmfTwiml(digits, wsUrl) {
  const safeDigits = String(digits).replace(/[^0-9*#wW]/g, "");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Play digits="${escapeXml(safeDigits)}" />\n  <Connect>\n    <Stream url="${escapeXml(wsUrl)}" />\n  </Connect>\n</Response>`;
}

function deriveWsUrl(publicUrl) {
  const base = String(publicUrl || "https://YOUR_PUBLIC_URL").replace(/\/$/, "");
  return `${base.replace(/^http/i, "ws")}/media-stream`;
}

async function saveTranscript(logDir, payload) {
  await fs.mkdir(logDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = String(payload.rep || payload.to || "call")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const filePath = path.join(logDir, `${stamp}-${slug || "call"}.json`);
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return filePath;
}

async function loadWsModule() {
  try {
    return await import("ws");
  } catch {
    throw new Error(
      'This provider requires the "ws" WebSocket package. Install it with: npm install ws',
    );
  }
}

function requireEnv(keys, env = process.env) {
  const missing = keys.filter((k) => !env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
  }
}

async function twilioApiRequest({ accountSid, authToken, method, endpoint, form }) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}${endpoint}`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const headers = { Authorization: `Basic ${auth}` };
  let body;
  if (form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form).toString();
  }
  const res = await fetch(url, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `Twilio API HTTP ${res.status}: ${data.message || JSON.stringify(data)}`,
    );
  }
  return data;
}

function buildVapiPayload(config, env = process.env) {
  const to = normalizePhone(config.to);
  const maxDurationSeconds = Math.max(
    180,
    Math.round(config.maxHoldMinutes * 60) + 180,
  );
  const tools = [{ type: "dtmf" }, { type: "endCall" }];
  if (config.mode === MODES["warm-transfer"]) {
    tools.push({
      type: "transferCall",
      destinations: [
        {
          type: "number",
          number: normalizePhone(config.userPhone),
          message: `Connecting ${config.name} now.`,
        },
      ],
    });
  }

  return {
    endpoint: "POST https://api.vapi.ai/call/phone",
    body: {
      phoneNumberId: env.VAPI_PHONE_NUMBER_ID || "<VAPI_PHONE_NUMBER_ID>",
      customer: {
        number: to,
        name: config.rep || to,
      },
      assistant: {
        name: "Contact Congress Assistant",
        firstMessageMode: "assistant-waits-for-user",
        model: {
          provider: "openai",
          model: env.VAPI_MODEL || "gpt-4o-mini",
          messages: [
            {
              role: "system",
              content: buildSystemPrompt(config),
            },
          ],
          tools,
        },
        voicemailDetection: {
          provider: "twilio",
          enabled: true,
        },
        voicemailMessage: buildSpokenScript({ ...config, mode: MODES.deliver }),
        silenceTimeoutSeconds: Math.min(3600, Math.round(config.maxHoldMinutes * 60)),
        maxDurationSeconds,
      },
    },
  };
}

async function runVapi(config) {
  requireEnv(["VAPI_API_KEY", "VAPI_PHONE_NUMBER_ID"]);
  const { body } = buildVapiPayload(config, process.env);

  const createRes = await fetch("https://api.vapi.ai/call/phone", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.VAPI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const created = await createRes.json().catch(() => ({}));
  if (!createRes.ok) {
    throw new Error(
      `Vapi call creation failed (${createRes.status}): ${created.message || JSON.stringify(created)}`,
    );
  }

  const callId = created.id;
  process.stdout.write(`Vapi call created: ${callId} (polling until ended)\n`);

  let latest = created;
  const deadline = Date.now() + (config.maxHoldMinutes * 60 + 240) * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    const pollRes = await fetch(`https://api.vapi.ai/call/${callId}`, {
      headers: { Authorization: `Bearer ${process.env.VAPI_API_KEY}` },
    });
    if (!pollRes.ok) continue;
    latest = await pollRes.json();
    if (latest.status === "ended") break;
  }

  const record = {
    provider: "vapi",
    callId,
    to: normalizePhone(config.to),
    rep: config.rep || null,
    mode: config.mode,
    status: latest.status || "unknown",
    endedReason: latest.endedReason || null,
    transcript: latest.transcript || null,
    messages: latest.messages || [],
    startedAt: latest.startedAt || null,
    endedAt: latest.endedAt || null,
  };
  const logPath = await saveTranscript(config.logDir, record);
  return { ...record, logPath };
}

function buildTwilioTools(mode) {
  const tools = [
    {
      type: "function",
      name: "send_dtmf",
      description:
        "Press telephone keypad digits to navigate an automated Congressional phone menu.",
      parameters: {
        type: "object",
        properties: {
          digits: {
            type: "string",
            description: "Digits to press, such as 1, 2, or a 5-digit ZIP code.",
          },
        },
        required: ["digits"],
      },
    },
    {
      type: "function",
      name: "end_call",
      description:
        "Hang up cleanly after delivering the message, leaving a voicemail, or hitting max hold.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string" },
        },
        required: ["reason"],
      },
    },
  ];

  if (mode === MODES["warm-transfer"]) {
    tools.push({
      type: "function",
      name: "transfer_to_user",
      description:
        "Bridge the constituent's phone number into the live call once the staffer agrees.",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string" },
        },
      },
    });
  }
  return tools;
}

function buildTwilioOpenAiPayload(config, env = process.env) {
  const wsUrl = deriveWsUrl(config.publicUrl);
  const model = env.OPENAI_REALTIME_MODEL || "gpt-4o-realtime-preview";
  return {
    twilioCall: {
      To: normalizePhone(config.to),
      From: env.TWILIO_PHONE_NUMBER || "<TWILIO_PHONE_NUMBER>",
      Url: `${String(config.publicUrl || "https://YOUR_PUBLIC_URL").replace(/\/$/, "")}/twiml`,
    },
    twiml: buildStreamTwiml(wsUrl),
    realtimeEndpoint: `wss://api.openai.com/v1/realtime?model=${model}`,
    sessionUpdate: {
      type: "session.update",
      session: {
        turn_detection: { type: "server_vad" },
        input_audio_format: "g711_ulaw",
        output_audio_format: "g711_ulaw",
        voice: env.OPENAI_VOICE || "alloy",
        instructions: buildSystemPrompt(config),
        modalities: ["text", "audio"],
        input_audio_transcription: { model: "whisper-1" },
        tools: buildTwilioTools(config.mode),
      },
    },
  };
}

function buildTwilioGeminiPayload(config, env = process.env) {
  const wsUrl = deriveWsUrl(config.publicUrl);
  const model = env.GEMINI_LIVE_MODEL || "models/gemini-2.0-flash-live-001";
  const declarations = buildTwilioTools(config.mode).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  return {
    twilioCall: {
      To: normalizePhone(config.to),
      From: env.TWILIO_PHONE_NUMBER || "<TWILIO_PHONE_NUMBER>",
      Url: `${String(config.publicUrl || "https://YOUR_PUBLIC_URL").replace(/\/$/, "")}/twiml`,
    },
    twiml: buildStreamTwiml(wsUrl),
    realtimeEndpoint:
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent",
    setupMessage: {
      setup: {
        model,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: env.GEMINI_VOICE || "Aoede",
              },
            },
          },
        },
        systemInstruction: {
          parts: [{ text: buildSystemPrompt(config) }],
        },
        tools: [{ functionDeclarations: declarations }],
      },
    },
  };
}

async function runTwilioBridge(config, engine) {
  const required = [
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_PHONE_NUMBER",
    engine === "openai" ? "OPENAI_API_KEY" : "GEMINI_API_KEY",
  ];
  requireEnv(required);
  if (!config.publicUrl) {
    throw new Error(
      `Provider twilio-${engine} requires --public-url pointing to this server (for example via ngrok or Cloudflare Tunnel).`,
    );
  }

  const { WebSocket, WebSocketServer } = await loadWsModule();
  const wsUrl = deriveWsUrl(config.publicUrl);
  const transcript = [];
  let activeCallSid = "";
  let activeState = CALL_STATES.DIALING.id;
  let resolveDone;
  const donePromise = new Promise((resolve) => {
    resolveDone = resolve;
  });

  const handleToolAction = async (name, args) => {
    transcript.push({ role: "tool", name, args, at: new Date().toISOString() });
    if (!activeCallSid) return { ok: false, error: "CallSid not ready" };

    if (name === "send_dtmf" && args?.digits) {
      activeState = CALL_STATES.IVR_NAVIGATION.id;
      await twilioApiRequest({
        accountSid: process.env.TWILIO_ACCOUNT_SID,
        authToken: process.env.TWILIO_AUTH_TOKEN,
        method: "POST",
        endpoint: `/Calls/${activeCallSid}.json`,
        form: { Twiml: buildDtmfTwiml(args.digits, wsUrl) },
      });
      return { ok: true, sent: args.digits };
    }

    if (name === "transfer_to_user" && config.mode === MODES["warm-transfer"]) {
      activeState = CALL_STATES.WARM_TRANSFER.id;
      await twilioApiRequest({
        accountSid: process.env.TWILIO_ACCOUNT_SID,
        authToken: process.env.TWILIO_AUTH_TOKEN,
        method: "POST",
        endpoint: `/Calls/${activeCallSid}.json`,
        form: { Twiml: buildTransferTwiml(normalizePhone(config.userPhone)) },
      });
      return { ok: true, transferredTo: normalizePhone(config.userPhone) };
    }

    if (name === "end_call") {
      activeState = CALL_STATES.COMPLETED.id;
      await twilioApiRequest({
        accountSid: process.env.TWILIO_ACCOUNT_SID,
        authToken: process.env.TWILIO_AUTH_TOKEN,
        method: "POST",
        endpoint: `/Calls/${activeCallSid}.json`,
        form: { Status: "completed" },
      });
      return { ok: true, ended: true };
    }

    return { ok: false, error: `Unsupported tool ${name}` };
  };

  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/twiml")) {
      res.writeHead(200, { "Content-Type": "text/xml" });
      res.end(buildStreamTwiml(wsUrl));
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  const wss = new WebSocketServer({ server, path: "/media-stream" });

  wss.on("connection", (twilioWs) => {
    let streamSid = "";
    let upstreamWs = null;

    if (engine === "openai") {
      const payload = buildTwilioOpenAiPayload(config, process.env);
      upstreamWs = new WebSocket(payload.realtimeEndpoint, {
        headers: {
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          "OpenAI-Beta": "realtime=v1",
        },
      });

      upstreamWs.on("open", () => {
        upstreamWs.send(JSON.stringify(payload.sessionUpdate));
      });

      upstreamWs.on("message", async (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "response.audio.delta" && msg.delta && streamSid) {
          twilioWs.send(
            JSON.stringify({
              event: "media",
              streamSid,
              media: { payload: msg.delta },
            }),
          );
        } else if (msg.type === "response.audio_transcript.done" && msg.transcript) {
          transcript.push({
            role: "assistant",
            text: msg.transcript,
            at: new Date().toISOString(),
          });
        } else if (
          msg.type === "conversation.item.input_audio_transcription.completed" &&
          msg.transcript
        ) {
          transcript.push({
            role: "office",
            text: msg.transcript,
            at: new Date().toISOString(),
          });
        } else if (msg.type === "response.function_call_arguments.done") {
          const parsedArgs = JSON.parse(msg.arguments || "{}");
          const result = await handleToolAction(msg.name, parsedArgs);
          upstreamWs.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: msg.call_id,
                output: JSON.stringify(result),
              },
            }),
          );
          upstreamWs.send(JSON.stringify({ type: "response.create" }));
        }
      });
    } else {
      const payload = buildTwilioGeminiPayload(config, process.env);
      const url = `${payload.realtimeEndpoint}?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
      upstreamWs = new WebSocket(url);

      upstreamWs.on("open", () => {
        upstreamWs.send(JSON.stringify(payload.setupMessage));
      });

      upstreamWs.on("message", async (raw) => {
        const msg = JSON.parse(raw.toString());
        const parts = msg.serverContent?.modelTurn?.parts || [];
        for (const part of parts) {
          if (part.text) {
            transcript.push({
              role: "assistant",
              text: part.text,
              at: new Date().toISOString(),
            });
          }
          if (part.inlineData?.data && streamSid) {
            const pcm24k = Buffer.from(part.inlineData.data, "base64");
            const pcm8k = resamplePcm16(pcm24k, 24000, 8000);
            const mulaw = pcm16ToMulaw(pcm8k);
            twilioWs.send(
              JSON.stringify({
                event: "media",
                streamSid,
                media: { payload: mulaw.toString("base64") },
              }),
            );
          }
        }

        const calls = msg.toolCall?.functionCalls || [];
        if (calls.length > 0) {
          const functionResponses = [];
          for (const call of calls) {
            const result = await handleToolAction(call.name, call.args || {});
            functionResponses.push({
              id: call.id,
              name: call.name,
              response: result,
            });
          }
          upstreamWs.send(JSON.stringify({ toolResponse: { functionResponses } }));
        }
      });
    }

    twilioWs.on("message", (raw) => {
      const data = JSON.parse(raw.toString());
      if (data.event === "start") {
        streamSid = data.start?.streamSid || "";
        activeCallSid = data.start?.callSid || activeCallSid;
      } else if (data.event === "media" && upstreamWs?.readyState === 1) {
        if (engine === "openai") {
          upstreamWs.send(
            JSON.stringify({
              type: "input_audio_buffer.append",
              audio: data.media.payload,
            }),
          );
        } else {
          const mulaw = Buffer.from(data.media.payload, "base64");
          const pcm8k = mulawToPcm16(mulaw);
          const pcm16k = resamplePcm16(pcm8k, 8000, 16000);
          upstreamWs.send(
            JSON.stringify({
              realtimeInput: {
                mediaChunks: [
                  {
                    mimeType: "audio/pcm;rate=16000",
                    data: pcm16k.toString("base64"),
                  },
                ],
              },
            }),
          );
        }
      } else if (data.event === "stop") {
        if (upstreamWs?.readyState === 1) upstreamWs.close();
        activeState = CALL_STATES.COMPLETED.id;
        resolveDone();
      }
    });

    twilioWs.on("close", () => {
      if (upstreamWs?.readyState === 1) upstreamWs.close();
      resolveDone();
    });
  });

  await new Promise((resolve) => server.listen(config.port, resolve));

  const callPayload =
    engine === "openai"
      ? buildTwilioOpenAiPayload(config, process.env).twilioCall
      : buildTwilioGeminiPayload(config, process.env).twilioCall;

  const created = await twilioApiRequest({
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    method: "POST",
    endpoint: "/Calls.json",
    form: callPayload,
  });
  activeCallSid = created.sid;
  process.stdout.write(`Twilio call created: ${activeCallSid} via twilio-${engine}\n`);

  const maxMs = Math.round(config.maxHoldMinutes * 60 + 240) * 1000;
  const timeout = setTimeout(async () => {
    await handleToolAction("end_call", { reason: "max_hold_minutes_reached" }).catch(
      () => {},
    );
    resolveDone();
  }, maxMs);

  await donePromise;
  clearTimeout(timeout);
  wss.close();
  server.close();

  const record = {
    provider: `twilio-${engine}`,
    callSid: activeCallSid,
    to: normalizePhone(config.to),
    rep: config.rep || null,
    mode: config.mode,
    finalState: activeState,
    transcript,
  };
  const logPath = await saveTranscript(config.logDir, record);
  return { ...record, logPath };
}

export const PROVIDERS = Object.freeze({
  vapi: Object.freeze({
    id: "vapi",
    label: "Vapi Outbound Voice",
    requiredEnv: Object.freeze(["VAPI_API_KEY", "VAPI_PHONE_NUMBER_ID"]),
    buildPayload: buildVapiPayload,
    run: runVapi,
  }),
  "twilio-openai": Object.freeze({
    id: "twilio-openai",
    label: "Twilio Media Streams + OpenAI Realtime",
    requiredEnv: Object.freeze([
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "TWILIO_PHONE_NUMBER",
      "OPENAI_API_KEY",
    ]),
    buildPayload: buildTwilioOpenAiPayload,
    run: (config) => runTwilioBridge(config, "openai"),
  }),
  "twilio-gemini": Object.freeze({
    id: "twilio-gemini",
    label: "Twilio Media Streams + Gemini Live",
    requiredEnv: Object.freeze([
      "TWILIO_ACCOUNT_SID",
      "TWILIO_AUTH_TOKEN",
      "TWILIO_PHONE_NUMBER",
      "GEMINI_API_KEY",
    ]),
    buildPayload: buildTwilioGeminiPayload,
    run: (config) => runTwilioBridge(config, "gemini"),
  }),
});

export function buildDryRunPlan(config, env = process.env) {
  const provider = PROVIDERS[config.provider];
  return {
    dryRun: true,
    reason: config.dryRun
      ? "--dry-run flag set."
      : "--confirm-script not passed. Live calling is blocked until you review and pass --confirm-script.",
    provider: provider.id,
    providerLabel: provider.label,
    requiredEnv: provider.requiredEnv,
    mode: config.mode,
    to: normalizePhone(config.to),
    rep: config.rep || null,
    constituent: {
      name: config.name,
      location: config.location,
      userPhone: config.userPhone ? normalizePhone(config.userPhone) : null,
    },
    maxHoldMinutes: config.maxHoldMinutes,
    spokenScript: buildSpokenScript(config),
    callStates: Object.keys(CALL_STATES),
    providerPayload: provider.buildPayload(config, env),
  };
}

export async function executeCli(argv) {
  const config = parseArgs(argv);
  if (config.help) {
    return { exitCode: 0, output: HELP_TEXT };
  }

  if (config.messageFile && !config.message) {
    config.message = (await fs.readFile(config.messageFile, "utf8")).trim();
  }

  const validation = validateCallConfig(config);
  if (!validation.ok) {
    return {
      exitCode: 1,
      error: `Invalid call configuration:\n- ${validation.errors.join("\n- ")}\n`,
    };
  }

  if (!validation.canDialLive) {
    const plan = buildDryRunPlan(config, process.env);
    return {
      exitCode: 0,
      output: `${JSON.stringify(plan, null, 2)}\n`,
      plan,
    };
  }

  const provider = PROVIDERS[config.provider];
  const outcome = await provider.run(config);
  return {
    exitCode: 0,
    output: `${JSON.stringify(outcome, null, 2)}\n`,
    outcome,
  };
}

async function main() {
  const res = await executeCli(process.argv.slice(2));
  if (res.error) {
    process.stderr.write(res.error);
  }
  if (res.output) {
    process.stdout.write(res.output);
  }
  process.exitCode = res.exitCode;
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exitCode = 1;
  });
}
