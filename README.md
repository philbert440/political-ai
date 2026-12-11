# Political AI

Two open-source Agent Skills, zero-edit copy-paste prompts, and Node.js scripts you drop into whatever AI you already run so it can look up and contact your U.S. House Representative, U.S. Senators, State House Representative, and State Senator in your own words.

Paste a prompt or install a skill, answer one short round of questions about what you want to say and who you want to reach (one office or all of them), and let your agent handle the rest. It finds every matching representative, picks the right channel, navigates phone trees, sits on hold, fills `.gov` webforms up to CAPTCHA, or sends to published office emails after your go-ahead.

Pick what fits your AI setup:

- [PROMPT.md](PROMPT.md) is a single zero-edit prompt you can paste straight into any chat or agent (ChatGPT, Claude, Gemini, Grok, Codex, OpenClaw, or a local model) with no setup.
- `call-congress` is the Agent Skill for voice-capable AI agents and telephony tools that place phone calls, navigate menus, wait silently on hold, and deliver your message or warm-transfer you in.
- `write-congress` is the Agent Skill for text-only AI models and browser agents that handle official `.gov` webforms, published office emails, civic delivery gateways, or copy-ready packets.

Prefer a browser instead of a terminal? Use the interactive page at [philtompkins.com/political-ai](https://philtompkins.com/political-ai).

## Install the skills

Install both skills with one command:

```bash
npx skills add philbert440/political-ai
```

Install one skill at a time:

```bash
npx skills add philbert440/political-ai --skill call-congress
npx skills add philbert440/political-ai --skill write-congress
```

Install manually with `curl` into `~/.agents/skills/` (swap `~/.agents/skills/` for `~/.claude/skills/` if you use Claude Code):

```bash
mkdir -p ~/.agents/skills/call-congress/scripts ~/.agents/skills/call-congress/references
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/call-congress/SKILL.md -o ~/.agents/skills/call-congress/SKILL.md
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/call-congress/references/call-protocol.md -o ~/.agents/skills/call-congress/references/call-protocol.md
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/call-congress/scripts/lookup-congress.mjs -o ~/.agents/skills/call-congress/scripts/lookup-congress.mjs
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/call-congress/scripts/call-congress.mjs -o ~/.agents/skills/call-congress/scripts/call-congress.mjs
chmod +x ~/.agents/skills/call-congress/scripts/*.mjs

mkdir -p ~/.agents/skills/write-congress/scripts ~/.agents/skills/write-congress/references
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/write-congress/SKILL.md -o ~/.agents/skills/write-congress/SKILL.md
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/write-congress/references/text-channels.md -o ~/.agents/skills/write-congress/references/text-channels.md
curl -fsSL https://raw.githubusercontent.com/philbert440/political-ai/main/skills/write-congress/scripts/lookup-congress.mjs -o ~/.agents/skills/write-congress/scripts/lookup-congress.mjs
chmod +x ~/.agents/skills/write-congress/scripts/*.mjs
```

## Copy-paste prompts for any AI

No skill loader is required and there are no brackets to edit. Copy one of these prompts straight into your AI and answer its questions:

- Universal voice or text prompt: [PROMPT.md](PROMPT.md)
- Voice-focused prompt: [skills/call-congress/PROMPT.md](skills/call-congress/PROMPT.md)
- Text-focused prompt: [skills/write-congress/PROMPT.md](skills/write-congress/PROMPT.md)

Telephony backends such as Vapi, ElevenLabs, and Retell run call audio rather than chat interviews. Use them through `call-congress.mjs` instead of pasting an interview prompt directly.

## Quick CLI usage

Both scripts require Node.js 20 or newer and use zero external npm packages.

Look up your U.S. House Representative and U.S. Senators by ZIP code, or pass `--address` to also resolve your State House Representative and State Senator (including published office emails where listed). Filter output with `--chamber` (`all`, `house`, `senate`, `state-house`, `state-senate`, `federal`, or `state`):

```bash
node skills/call-congress/scripts/lookup-congress.mjs --zip 23220
node skills/call-congress/scripts/lookup-congress.mjs --zip 23220 --chamber house
node skills/call-congress/scripts/lookup-congress.mjs --address "1000 Bank St, Richmond, VA 23219"
node skills/call-congress/scripts/lookup-congress.mjs --address "1000 Bank St, Richmond, VA 23219" --chamber state-house
node skills/call-congress/scripts/lookup-congress.mjs --zip 22030 --json
```

Preview a voice call without dialing (dry run is the default unless `--confirm-script` is passed):

```bash
node skills/call-congress/scripts/call-congress.mjs \
  --provider vapi \
  --to "+12025550100" \
  --rep "Rep. Jane Smith" \
  --name "Jane Doe" \
  --location "Richmond, VA 23220" \
  --topic "H.R. 1234" \
  --message "Please vote yes on H.R. 1234. Reliable local infrastructure matters to my neighborhood." \
  --dry-run
```

## Supported voice paths

- `call-congress.mjs --provider vapi` uses `VAPI_API_KEY` and `VAPI_PHONE_NUMBER_ID` with built-in Node.js `fetch` and zero external dependencies. It supports `--mode deliver` for autonomous delivery, `--mode warm-transfer --user-phone +1...` to wait on hold and bridge you in once a live staffer agrees, `--lookup-json` to verify the dialed number against lookup output, and opt-in `--save-transcript` with upfront transcription disclosure.
- Any voice-capable AI agent with native telephony tools can follow `skills/call-congress/SKILL.md` and `skills/call-congress/references/call-protocol.md` directly.

## Safety and disclosure

- Neither skill dials a phone number, sends an email, or submits a webform without your explicit approval of the final wording and recipients.
- Voice calls always disclose that an AI assistant is calling on your behalf and never impersonate a human.
- Transcript saving is off by default and requires explicit opt-in (`--save-transcript`) with upfront disclosure.
- Text workflows stop before CAPTCHAs and final submit buttons so you stay in control.

## Repository layout

```text
PROMPT.md
skills/
  call-congress/
    SKILL.md
    PROMPT.md
    references/call-protocol.md
    scripts/lookup-congress.mjs
    scripts/call-congress.mjs
  write-congress/
    SKILL.md
    PROMPT.md
    references/text-channels.md
    scripts/lookup-congress.mjs
test/
  scripts.test.mjs
```

## Run tests

```bash
node --test test/scripts.test.mjs
```

## License

MIT. See [LICENSE](LICENSE).
