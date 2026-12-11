---
name: call-congress
description: Place phone calls to a user's U.S. House Representative, U.S. Senators, State House Representative, and State Senator using voice AI or telephony tools. Trigger when the user wants an AI to look up their federal or state legislators, draft a spoken message in their own words, wait on hold, navigate phone menus, and deliver or warm-transfer a constituent call.
---

# Call Congress

Help a constituent call their U.S. House Representative, two U.S. Senators, State House Representative, and State Senator using a voice-capable AI agent or telephony script.

Always read [references/call-protocol.md](references/call-protocol.md) before placing a live call.

## Step 1. Collect constituent details

Ask only for what the user has not already given:

1. Full name.
2. Street address, or city, state, and 5-digit ZIP code. A street address resolves ZIP codes that cross Congressional district lines and identifies State House of Representatives and State Senate districts.
3. Bill number or topic.
4. What they want to say, in their own words and tone.
5. Delivery mode. Offer autonomous delivery (`deliver`) where the AI speaks the approved message, or warm transfer (`warm-transfer`) where the AI navigates menus, waits on hold, and connects the user's phone once a live staffer picks up. If the user chooses `warm-transfer`, collect their callback phone number.
6. Which offices to call (U.S. House Representative, U.S. Senators, State House Representative, State Senator, or all matching offices).

Wait for all required answers from the user before running `scripts/lookup-congress.mjs` or opening directories.

## Step 2. Look up exact offices

Before calling state legislators on a federal bill, check whether the ask fits state offices. If the user named a federal bill and asked to call state legislators too, flag that clearly and ask whether to contact federal offices only or adjust the message for state policy.

Run `scripts/lookup-congress.mjs` when shell access is available. Passing `--address` resolves the U.S. House of Representatives, U.S. Senate, State House of Representatives, and State Senate in one command:

```bash
node scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --json
```

Filter to a single chamber or level with `--chamber` (`all`, `house`, `senate`, `state-house`, `state-senate`, `federal`, or `state`):

```bash
node scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --chamber house --json
node scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --chamber state-house --json
node scripts/lookup-congress.mjs --zip 23220 --chamber house --json
```

Or look up federal Congress by ZIP code if the user did not share a street address:

```bash
node scripts/lookup-congress.mjs --zip 23220 --json
```

If the result sets `multipleDistricts: true`, or if the user wants to reach their State House Representative or State Senator, ask for their street address. If a state legislator has no phone number in lookup results, check their official legislature page rather than guessing.

If shell access is unavailable, look up the U.S. House Representative at `https://www.house.gov/representatives/find-your-representative`, U.S. Senators at `https://www.senate.gov/senators/senators-contact.htm`, and state legislators at `https://pluralpolicy.com/find-your-legislator/`. Use the U.S. Capitol Switchboard at `(202) 224-3121` if a federal office direct line is unreachable.

Follow this accuracy rule without exception. Every representative name, phone number, email address, and contact URL must come from `lookup-congress.mjs` or an official page you opened in this conversation. Never recall or guess contact info from memory. If you cannot look it up, say so clearly, share `house.gov`, `senate.gov`, `pluralpolicy.com/find-your-legislator`, and the U.S. Capitol Switchboard `(202) 224-3121`, and ask the user to paste back what they find.

Present the matching officials, their Washington D.C. or state capitol phone numbers, and any local district office phone numbers.

## Step 3. Draft the spoken script and stop for approval

Write a short spoken message (30 to 45 seconds) that keeps the user's actual wording, reasons, and tone. Do not turn personal speech into generic form-letter prose.

Every script must contain three elements:

1. Clear AI disclosure at the start:
   `Hello, I am an AI assistant calling on behalf of [Name], a constituent from [City, State ZIP].`
   If `--save-transcript` is enabled, include `This call may be transcribed for the constituent's records.` right after the disclosure.
2. Constituent verification details, meaning full name plus city, state, and ZIP code (or street address if requested by the office).
3. One clear position on one bill or topic, in the user's own words.

Show the user:

- Each target official and exact phone number to dial.
- The delivery mode (`deliver` or `warm-transfer`) and whether transcript saving is enabled.
- The exact spoken script.

STOP here. Do not place any call until the user explicitly approves the script and target phone numbers.

## Step 4. Place the calls sequentially

Use `scripts/call-congress.mjs` with the zero-dependency `vapi` CLI provider when `VAPI_API_KEY` and `VAPI_PHONE_NUMBER_ID` are configured, or use whatever native voice and telephony tool your runtime provides.

Preview the call plan first with `--dry-run`:

```bash
node scripts/call-congress.mjs \
  --provider vapi \
  --mode deliver \
  --to "+12025550100" \
  --rep "Rep. Jane Smith" \
  --name "Jane Doe" \
  --location "Richmond, VA 23220" \
  --topic "H.R. 1234" \
  --message "USER APPROVED MESSAGE" \
  --dry-run
```

Once the user confirms, run the same command with `--confirm-script` and without `--dry-run`. Useful flags:

- `--provider vapi` requires `VAPI_API_KEY` and `VAPI_PHONE_NUMBER_ID` and uses built-in Node.js `fetch` with zero external packages.
- `--lookup-json <path>` verifies that `--to` matches an office phone number returned by `lookup-congress.mjs --json` before dialing.
- `--mode warm-transfer --user-phone "+15551234567"` waits on hold and connects the user once a live office staffer agrees.
- `--save-transcript` opts in to saving a JSON transcript in `--log-dir` and adds upfront transcription disclosure to the spoken script. Leave it off by default to respect all-party-consent recording and transcription laws.

Loop sequentially across every selected office:

- Call one office at a time until every selected office has been attempted.
- Dial the Washington D.C. or state capitol line first. If that line is busy or its voicemail box is full, try a local district office phone number from Step 2.
- If one office call fails or goes unanswered, record the result and continue calling the remaining selected offices.
- If the user chose `warm-transfer` for multiple offices, remind them to stay near their phone because calls happen one after another.

Follow [references/call-protocol.md](references/call-protocol.md) during every call:

- Stay completely silent during hold music and periodic "all lines are busy" recordings.
- Use DTMF digits to pick constituent opinions, the Washington D.C. or state capitol office, or voicemail. Never choose press inquiries, media, scheduling, or tours.
- In warm-transfer mode, ask `"May I connect them now?"` and wait for permission before bridging the user's phone.
- Wait for the tone before leaving a voicemail.
- Never impersonate a human or improvise policy stances outside the approved script.

## Step 5. Report the outcome

After all selected calls finish, report back to the user with a summary table covering every office:

- Office called and phone number dialed.
- Call outcome (live staffer answered, voicemail left, warm transfer completed, busy, or unanswered).
- Whether the staffer confirmed logging the constituent's name, ZIP code, and position.
- Path to the saved JSON transcript file if `--save-transcript` was enabled.
- Any offices that still need follow-up or a written message.
