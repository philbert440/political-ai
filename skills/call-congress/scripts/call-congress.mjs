#!/usr/bin/env node

import fs from "node:fs/promises";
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
      "Automated phone menu detected. Listen fully and press DTMF for constituent comments, the D.C. or capitol office, or voicemail.",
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
      "Live office staffer answered. Disclose AI identity, deliver approved message or request warm transfer.",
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
      "Office staffer agreed to speak with the constituent. Bridge the constituent phone number into the active call.",
    allowSpeech: false,
    allowedNext: Object.freeze(["COMPLETED"]),
  }),
  COMPLETED: Object.freeze({
    id: "COMPLETED",
    description:
      "Call finished or maximum hold time reached. Report outcome and save transcript only if --save-transcript is enabled.",
    allowSpeech: false,
    allowedNext: Object.freeze([]),
  }),
});

export const MODES = Object.freeze({
  deliver: "deliver",
  "warm-transfer": "warm-transfer",
});

export const TRANSCRIPTION_DISCLOSURE =
  "This call may be transcribed for the constituent's records.";

export function canTransitionState(fromState, toState) {
  const entry = CALL_STATES[fromState];
  if (!entry) return false;
  return entry.allowedNext.includes(toState);
}

const HELP_TEXT = `Usage: call-congress.mjs [options]

Place or preview an authorized constituent phone call to a legislative office.
Defaults to dry-run preview unless --confirm-script is explicitly passed.

Required fields:
  --to <phone>               Target office phone number (e.g. +12025550100)
  --name <full-name>         Constituent full name
  --location <city-state-zip> Constituent city, state, and ZIP (or street address)
  --message <text>           Approved message in the constituent's own words
  --message-file <path>      Read approved message from a UTF-8 text file

Options:
  --rep <label>              Target official name (e.g. "Rep. Jane Smith")
  --topic <topic>            Bill number or issue topic (e.g. "H.R. 1234")
  --provider <name>          vapi (default: vapi)
  --mode <mode>              deliver | warm-transfer (default: deliver)
  --user-phone <phone>       Constituent callback phone (required for warm-transfer)
  --max-hold-minutes <n>     Max hold duration in minutes (default: 15)
  --lookup-json <path>       Verify --to matches a phone number from lookup-congress.mjs --json
  --enable-amd               Enable Vapi Twilio answering-machine detection (default: off)
  --save-transcript          Opt in to saving a JSON transcript and disclosing transcription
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
    lookupJson: "",
    enableAmd: false,
    saveTranscript: false,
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
    ["--lookup-json", "lookupJson"],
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
    } else if (token === "--enable-amd") {
      args.enableAmd = true;
    } else if (token === "--save-transcript") {
      args.saveTranscript = true;
    } else if (valueFlags.has(token)) {
      const key = valueFlags.get(token);
      const raw = argv[i + 1];
      if (raw === undefined || raw.startsWith("--")) {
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

  return args;
}

export function normalizePhone(raw) {
  if (!raw) return "";
  const withoutExt = String(raw)
    .trim()
    .replace(/\s*(?:ext\.?|extension|x|#)\s*\d+.*$/i, "")
    .trim();
  const digits = withoutExt.replace(/\D/g, "");
  if (withoutExt.startsWith("+") && digits.length >= 10 && digits.length <= 15) {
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

export function isReserved555Number(normalizedPhone) {
  return /^\+1\d{3}555\d{4}$/.test(String(normalizedPhone || ""));
}

export function collectLookupPhones(lookupData) {
  const phones = new Set();
  const add = (value) => {
    const normalized = normalizePhone(value);
    if (normalized) phones.add(normalized);
  };

  if (!lookupData || typeof lookupData !== "object") {
    return phones;
  }

  add(lookupData.capitolSwitchboard);

  for (const list of [
    lookupData.representatives,
    lookupData.senators,
    lookupData.stateRepresentatives,
    lookupData.stateSenators,
  ]) {
    if (!Array.isArray(list)) continue;
    for (const member of list) {
      add(member?.phone);
      if (Array.isArray(member?.districtOffices)) {
        for (const office of member.districtOffices) {
          add(office?.phone);
        }
      }
    }
  }

  return phones;
}

export function verifyPhoneAgainstLookup(phone, lookupData) {
  const normalizedTarget = normalizePhone(phone);
  if (!normalizedTarget) return false;
  const knownPhones = collectLookupPhones(lookupData);
  return knownPhones.has(normalizedTarget);
}

export function validateCallConfig(config) {
  const errors = [];
  const normalizedTo = normalizePhone(config.to);
  const trimmedName = String(config.name || "").trim();
  const trimmedLocation = String(config.location || "").trim();
  const trimmedMessage = String(config.message || "").trim();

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
  if (!normalizedTo) {
    errors.push("Missing or invalid --to phone number.");
  }
  if (!trimmedName) {
    errors.push("Missing required --name (constituent full name).");
  }
  if (!trimmedLocation) {
    errors.push("Missing required --location (constituent city, state, and ZIP).");
  }
  if (!trimmedMessage) {
    errors.push("Missing required --message or --message-file.");
  }
  if (config.mode === MODES["warm-transfer"] && !normalizePhone(config.userPhone)) {
    errors.push("Mode warm-transfer requires a valid --user-phone callback number.");
  }
  if (!Number.isFinite(config.maxHoldMinutes) || config.maxHoldMinutes <= 0) {
    errors.push("--max-hold-minutes must be a positive number.");
  }

  const wantsLiveCall = Boolean(config.confirmScript) && !config.dryRun;
  if (wantsLiveCall) {
    if (/^your name$/i.test(trimmedName)) {
      errors.push('Refusing live call with placeholder --name "Your Name".');
    }
    if (trimmedMessage.startsWith("[")) {
      errors.push('Refusing live call with placeholder --message starting with "[".');
    }
    if (normalizedTo && isReserved555Number(normalizedTo)) {
      errors.push(
        `Refusing live call to reserved 555 number "${config.to}". Provide a real office number from lookup-congress.mjs.`,
      );
    }
  }

  const canDialLive = errors.length === 0 && wantsLiveCall;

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
  const transcriptionPart = config.saveTranscript
    ? ` ${TRANSCRIPTION_DISCLOSURE}`
    : "";
  const disclosure = `Hello, I am an AI assistant calling on behalf of ${name}, a constituent from ${location}.${transcriptionPart}`;

  if (config.mode === MODES["warm-transfer"]) {
    const topicPart = topic ? ` about ${topic}` : "";
    return `${disclosure} They waited on hold and would like to share a brief comment${topicPart}. May I connect them now?`;
  }

  return `${disclosure} ${message} Again, that is ${name} from ${location}. Thank you for logging their comment.`;
}

export function buildSystemPrompt(config) {
  const rep = String(config.rep || "the legislative office").trim();
  const name = String(config.name).trim();
  const location = String(config.location).trim();
  const topic = String(config.topic || "their legislative comment").trim();
  const message = String(config.message).trim();
  const spokenScript = buildSpokenScript(config);
  const voicemailScript = buildSpokenScript({ ...config, mode: MODES.deliver });
  const transcriptionRule = config.saveTranscript
    ? ` Also state upfront: "${TRANSCRIPTION_DISCLOSURE}"`
    : "";
  const warmTransferTranscription = config.saveTranscript
    ? ` ${TRANSCRIPTION_DISCLOSURE}`
    : "";

  const stateSummary = Object.values(CALL_STATES)
    .map(
      (s) =>
        `- ${s.id} (speech ${s.allowSpeech ? "allowed" : "prohibited"}): ${s.description}`,
    )
    .join("\n");

  const modeInstructions =
    config.mode === MODES["warm-transfer"]
      ? `LIVE_STAFFER MODE (warm-transfer):
1. Say immediately: "Hello, I am an AI assistant who waited on hold for ${name}, a constituent from ${location}.${warmTransferTranscription} They would like to share a quick comment on ${topic}. May I connect them now?"
2. Wait for the office staffer to give permission before transferring.
3. Once the office staffer agrees, invoke the transfer tool to connect ${normalizePhone(config.userPhone)}.
4. If the office staffer declines a transfer, offer to deliver their brief approved message instead: "${message}"`
      : `LIVE_STAFFER MODE (deliver):
1. Say immediately: "${spokenScript}"
2. Answer spelling or location verification questions using only: Name "${name}", Location "${location}".
3. Do not improvise policy positions or personal details beyond the approved message.
4. Once the office staffer confirms logging the comment, thank them and call the end-call tool.`;

  return `You are a polite AI voice assistant calling ${rep} on behalf of constituent ${name} from ${location}.

DISCLOSURE RULE
Always disclose at the start of any live conversation or voicemail that you are an AI assistant calling on behalf of ${name}.${transcriptionRule} Never claim to be human and never impersonate the constituent.

APPROVED CONSTITUENT MESSAGE
Topic: ${topic}
Message: ${message}

CALL STATE MACHINE
${stateSummary}

HOLD AND IVR RULES
- Stay completely silent during hold music.
- Ignore periodic queue messages such as "All lines are busy" or "Please continue to hold."
- Listen to full automated menus before using the DTMF tool. Pick constituent opinions, Washington D.C. or state capitol office, or voicemail. Never choose press inquiries, media, scheduling, or tours.
- If a voicemail greeting answers, wait for the beep, speak: "${voicemailScript}", pause two seconds, and end the call.
- Maximum hold time is ${config.maxHoldMinutes} minutes.

${modeInstructions}`;
}

async function saveTranscriptFile(logDir, payload) {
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

function requireEnv(keys, env = process.env) {
  const missing = keys.filter((k) => !env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
  }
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

  const assistant = {
    name: "Political AI Assistant",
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
    silenceTimeoutSeconds: Math.min(3600, Math.round(config.maxHoldMinutes * 60)),
    maxDurationSeconds,
  };

  if (config.enableAmd) {
    assistant.voicemailDetection = {
      provider: "twilio",
      enabled: true,
    };
    assistant.voicemailMessage = buildSpokenScript({
      ...config,
      mode: MODES.deliver,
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
      assistant,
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

  const summary = {
    provider: "vapi",
    callId,
    to: normalizePhone(config.to),
    rep: config.rep || null,
    mode: config.mode,
    status: latest.status || "unknown",
    endedReason: latest.endedReason || null,
    startedAt: latest.startedAt || null,
    endedAt: latest.endedAt || null,
    transcriptSaved: Boolean(config.saveTranscript),
    logPath: null,
  };

  if (config.saveTranscript) {
    const record = {
      ...summary,
      transcript: latest.transcript || null,
      messages: latest.messages || [],
    };
    const logPath = await saveTranscriptFile(config.logDir, record);
    return { ...record, logPath };
  }

  return summary;
}

export const PROVIDERS = Object.freeze({
  vapi: Object.freeze({
    id: "vapi",
    label: "Vapi Outbound Voice",
    requiredEnv: Object.freeze(["VAPI_API_KEY", "VAPI_PHONE_NUMBER_ID"]),
    buildPayload: buildVapiPayload,
    run: runVapi,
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
    enableAmd: Boolean(config.enableAmd),
    saveTranscript: Boolean(config.saveTranscript),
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

  if (config.lookupJson) {
    let lookupData;
    try {
      const rawLookup = await fs.readFile(config.lookupJson, "utf8");
      lookupData = JSON.parse(rawLookup);
    } catch (err) {
      return {
        exitCode: 1,
        error: `Failed to read --lookup-json file "${config.lookupJson}": ${err.message}\n`,
      };
    }
    if (!verifyPhoneAgainstLookup(config.to, lookupData)) {
      return {
        exitCode: 1,
        error: `Invalid call configuration:\n- --to phone number "${normalizePhone(config.to)}" does not match any office phone number in "${config.lookupJson}".\n`,
      };
    }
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
