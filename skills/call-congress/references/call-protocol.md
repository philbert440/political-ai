# Congressional voice call protocol

This reference defines how voice agents handle automated phone trees, hold queues, live staffers, voicemails, and disclosure rules when calling U.S. House and Senate offices.

## Call state machine

Every call moves through seven explicit states:

| State | Entry condition | Agent behavior | Allowed next states |
| --- | --- | --- | --- |
| `DIALING` | Outbound call initiated | Stay silent until answered | `IVR_NAVIGATION`, `HOLD_WAIT`, `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `IVR_NAVIGATION` | Automated greeting or menu detected | Listen to options, send DTMF digit for constituent comments or voicemail | `IVR_NAVIGATION`, `HOLD_WAIT`, `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `HOLD_WAIT` | Hold music or queue message playing | Do not speak. Ignore periodic busy recordings | `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `LIVE_STAFFER` | Live human answers | Disclose AI identity, deliver approved message or request warm transfer | `WARM_TRANSFER`, `COMPLETED` |
| `VOICEMAIL` | Voicemail greeting and beep detected | Wait for beep, speak disclosure and approved message, hang up | `COMPLETED` |
| `WARM_TRANSFER` | Staffer agrees to speak with constituent | Bridge constituent callback number into the live call | `COMPLETED` |
| `COMPLETED` | Call ended or max hold time reached | Save transcript and report outcome | None |

## Hold-music discipline

Congressional switchboards and Senate lines routinely place callers on hold for 5 to 20 minutes during major votes.

- Never speak over hold music. Voice activity detection triggers false interruptions if the agent talks during music breaks.
- Ignore periodic queue announcements such as "All of our staff are assisting other callers" or "Your call is important to us."
- Wait for an interactive greeting from a live person (for example, "Senator Smith's office, how can I help you?") or a clear voicemail prompt followed by a beep.
- Enforce a maximum hold limit (default 15 minutes) so calls do not burn telephony minutes indefinitely.

## IVR navigation rules

Many House and Senate offices run a short phone tree before connecting to an intern or mailbox.

- Listen to the full menu before sending a DTMF tone.
- Choose options labeled for constituent opinions, legislative comments, Washington D.C. office, or leaving a message.
- Avoid options for press, media, scheduling, casework, or Capitol tours unless the user specifically asked for casework.
- If an automated system asks for a 5-digit ZIP code, send the constituent's ZIP code via DTMF.
- If a Washington D.C. line rings busy or its voicemail box is full, call one of the member's local district or state offices instead. District offices log constituent tallies into the same system.

## What offices require to tally a call

Staffers log calls into correspondence software (most commonly IQ or Fireside21). To count as a constituent call, the office almost always needs:

1. The constituent's full name.
2. The constituent's city, state, and 5-digit ZIP code (some offices ask for a street address to confirm district residency).
3. A single clear position on a specific bill number or topic.

Keep spoken comments under 45 seconds. Staffers summarize the call into one stance code (for example, `Support H.R. 1234`). Long speeches do not change the tally and tie up phone lines for other constituents.

## AI disclosure and legal notes

- Always state upfront that an AI assistant is calling on behalf of the named constituent. Never impersonate a human or clone a voice to deceive staff.
- Under U.S. FCC rules implementing the Telephone Consumer Protection Act (TCPA), AI-generated voices count as artificial voices for outbound calling restrictions. Obtain explicit, documented user consent for the target number and script before every call, and never place bulk, unsolicited, or automated campaign calls.
- Some Congressional offices choose not to log automated or AI-spoken calls. If a staffer declines an AI-delivered comment, thank them politely, end the call, and offer the user either `--mode warm-transfer` (where the AI only waits on hold and the human speaks live) or the `write-congress` skill.
