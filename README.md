# Contact Congress

Two open-source Agent Skills, copy-paste prompts, and Node.js scripts you run on your own AI system to contact your U.S. House Representative, U.S. Senators, State House Representative, and State Senator in your own words.

Pick the skill that matches what your AI can do:

- `call-congress` for voice-capable AI agents and voice platforms that place the phone call, navigate phone menus, wait silently on hold, and deliver your message in your own words (or bridge your phone in when a live staffer answers).
- `write-congress` for text-only AI agents and chat models that look up your federal and state legislators, draft your message in your own words, and deliver it through official `.gov` webforms, direct state `.gov` email, Resistbot, or a copy-ready packet.

Prefer a browser instead of a terminal or agent? Use the interactive workbench at [philtompkins.com/political-ai](https://philtompkins.com/political-ai).

## Install the skills

Install both skills with one command:

```bash
npx skills add philbert440/contact-congress
```

Install one skill at a time:

```bash
npx skills add philbert440/contact-congress --skill call-congress
npx skills add philbert440/contact-congress --skill write-congress
```

Install manually with `curl` (Claude Code, Codex, Cursor, or any Agent Skills directory):

```bash
mkdir -p ~/.claude/skills/call-congress/scripts ~/.claude/skills/call-congress/references
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/call-congress/SKILL.md -o ~/.claude/skills/call-congress/SKILL.md
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/call-congress/references/call-protocol.md -o ~/.claude/skills/call-congress/references/call-protocol.md
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/call-congress/scripts/lookup-congress.mjs -o ~/.claude/skills/call-congress/scripts/lookup-congress.mjs
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/call-congress/scripts/call-congress.mjs -o ~/.claude/skills/call-congress/scripts/call-congress.mjs
chmod +x ~/.claude/skills/call-congress/scripts/*.mjs

mkdir -p ~/.claude/skills/write-congress/references
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/write-congress/SKILL.md -o ~/.claude/skills/write-congress/SKILL.md
curl -fsSL https://raw.githubusercontent.com/philbert440/contact-congress/main/skills/write-congress/references/text-channels.md -o ~/.claude/skills/write-congress/references/text-channels.md
```

## Copy-paste prompts for any AI

No skill loader required. Copy one of these prompts into ChatGPT, Claude, Gemini, Grok, Vapi, ElevenLabs, or any local model:

- Copy the voice AI prompt from [skills/call-congress/PROMPT.md](skills/call-congress/PROMPT.md)
- Copy the text AI prompt from [skills/write-congress/PROMPT.md](skills/write-congress/PROMPT.md)

## Quick CLI usage

Both scripts require Node.js 20 or newer. `lookup-congress.mjs` and the `vapi` provider in `call-congress.mjs` use zero external packages.

Look up your U.S. House Representative and U.S. Senators by ZIP code, or pass `--address` to also resolve your State House Representative and State Senator (including direct `.gov` email addresses where published). Filter output with `--chamber` (`all`, `house`, `senate`, `state-house`, `state-senate`, `federal`, or `state`):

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
  --to "+12022256365" \
  --rep "Rep. Jennifer McClellan" \
  --name "Jane Doe" \
  --location "Richmond, VA 23220" \
  --topic "H.R. 1234" \
  --message "Please vote yes on H.R. 1234. Affordable transit keeps my neighborhood connected." \
  --dry-run
```

## Supported voice providers

`call-congress.mjs` supports three telephony paths:

- `vapi` uses `VAPI_API_KEY` and `VAPI_PHONE_NUMBER_ID` with built-in Node `fetch`.
- `twilio-openai` bridges Twilio Media Streams (`g711_ulaw`) to the OpenAI Realtime API (`npm install ws`).
- `twilio-gemini` bridges Twilio Media Streams to the Gemini Live WebSocket API with pure JavaScript μ-law and PCM16 conversion (`npm install ws`).

Every provider supports `--mode deliver` for autonomous delivery and `--mode warm-transfer --user-phone +1...` to wait on hold and bridge you in once a live staffer answers.

## Safety and disclosure

- Neither skill dials a phone number or submits a webform without your explicit approval of the final wording and recipient.
- Voice calls always disclose that an AI assistant is calling on your behalf and never impersonate a human.
- Text workflows stop before CAPTCHAs and final submit buttons so you stay in control.

## Repository layout

```text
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
test/
  scripts.test.mjs
```

## Run tests

```bash
node --test test/scripts.test.mjs
```

## License

MIT. See [LICENSE](LICENSE).
