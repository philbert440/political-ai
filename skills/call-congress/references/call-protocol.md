# Legislative voice call protocol

This reference defines how voice agents handle automated phone trees, hold queues, live staffers, voicemails, and disclosure rules when calling federal Congressional offices and state capitol legislative offices.

## Call state machine

Every call moves through seven explicit states:

| State | Entry condition | Agent behavior | Allowed next states |
| --- | --- | --- | --- |
| `DIALING` | Outbound call initiated | Stay silent until answered | `IVR_NAVIGATION`, `HOLD_WAIT`, `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `IVR_NAVIGATION` | Automated greeting or menu detected | Listen to options, send DTMF digit for constituent comments or voicemail | `IVR_NAVIGATION`, `HOLD_WAIT`, `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `HOLD_WAIT` | Hold music or queue message playing | Do not speak. Ignore periodic busy recordings | `LIVE_STAFFER`, `VOICEMAIL`, `COMPLETED` |
| `LIVE_STAFFER` | Live human answers | Disclose AI identity, deliver approved message or request warm transfer | `WARM_TRANSFER`, `COMPLETED` |
| `VOICEMAIL` | Voicemail greeting and beep detected | Wait for beep, speak disclosure and approved message, hang up | `COMPLETED` |
| `WARM_TRANSFER` | Office staffer agrees to speak with constituent | Bridge constituent callback number into the live call | `COMPLETED` |
| `COMPLETED` | Call ended or max hold time reached | Report outcome and save transcript only if opted in | None |

## Hold-music discipline

Federal switchboards and state capitol lines routinely place callers on hold for 5 to 20 minutes during active sessions and major votes.

- Never speak over hold music. Voice activity detection triggers false interruptions if the agent talks during music breaks.
- Ignore periodic queue announcements such as "All of our staff are assisting other callers" or "Your call is important to us."
- Wait for an interactive greeting from a live person (for example, "Representative Smith's office, how can I help you?") or a clear voicemail prompt followed by a beep.
- Enforce a maximum hold limit (default 15 minutes) so calls do not burn telephony minutes indefinitely.

## IVR navigation rules

Many U.S. House, U.S. Senate, and state capitol offices run a short phone tree before connecting to an intern, legislative aide, or mailbox.

- Listen to the full menu before sending a DTMF tone.
- For federal offices, choose options labeled for constituent opinions, legislative comments, the Washington D.C. office, or leaving a message.
- For state legislative offices, choose options labeled for constituent comments, legislative opinions, the representative's or senator's office, or leaving a message. State capitol switchboards sometimes ask for the member's name or extension.
- Never choose press inquiries, media, scheduling, casework, or tours unless the user specifically asked for casework.
- If an automated system asks for a 5-digit ZIP code, send the constituent's ZIP code via DTMF.
- If a Washington D.C. or state capitol line rings busy or its voicemail box is full, call one of the member's local district office lines instead. District offices log constituent tallies into the same correspondence system.

## What offices require to tally a call

Legislative offices log calls into correspondence software (commonly IQ, Fireside21, or state legislature constituent trackers). To count as a constituent call, the office almost always needs:

1. The constituent's full name.
2. The constituent's city, state, and 5-digit ZIP code (some offices ask for a street address to confirm district residency).
3. A single clear position on a specific bill number or topic.

Keep spoken comments under 45 seconds. Staffers summarize the call into one stance code (for example, `Support H.R. 1234`). Long speeches do not change the tally and tie up phone lines for other constituents.

## AI disclosure and legal notes

This is general information, not legal advice.

- Always state upfront that an AI assistant is calling on behalf of the named constituent. Never impersonate a human or clone a voice to deceive staff.
- Under U.S. FCC rules implementing the Telephone Consumer Protection Act (TCPA), AI-generated voices are treated as artificial voices for outbound calling restrictions. Approval of the script by the constituent authorizes the agent on the caller's side, which is separate from called-party consent requirements that can apply under TCPA rules to artificial-voice calls to certain numbers (such as wireless lines or lines with specific protections). Never place bulk, unsolicited, or automated campaign calls.
- Several states have all-party-consent laws covering call recording and real-time transcription. Do not record or save transcripts by default. Only enable `--save-transcript` when the constituent explicitly opts in, and disclose upfront at the start of the call that the call may be transcribed for the constituent's records.
- Some legislative offices decline to log AI-spoken calls. If eligibility under calling rules is uncertain or if a staffer declines an AI-delivered comment, thank them politely, end the call, and use either `--mode warm-transfer` (where the AI waits on hold and the human speaks live) or written outreach through `write-congress`.
