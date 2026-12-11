---
name: write-congress
description: Help a user contact their U.S. House Representative, U.S. Senators, State House Representative, and State Senator using a text-only AI model without voice or telephony. Trigger when the user wants to find their federal or state legislators, draft a message in their own words, fill official webforms, send via email, Resistbot, or fax tools, or produce a copy-ready submission packet.
---

# Write Congress

Help a constituent write to their U.S. House Representative, two U.S. Senators, State House Representative, and State Senator using text-only tools.

Read [references/text-channels.md](references/text-channels.md) for how Congressional correspondence filters work and which channels reach an office reliably.

## Step 1. Collect constituent details

Ask only for what the user has not already shared:

1. Full name.
2. Full street address, city, state, and 5-digit ZIP code (plus ZIP+4 if known). Official `.house.gov` and `.senate.gov` contact forms validate residency by street address and ZIP code before accepting a message, and a street address also resolves State House of Representatives and State Senate districts.
3. Email address and phone number, because almost every legislative webform requires them.
4. Bill number or topic.
5. What they want to say, in their own words and tone.
6. Which chambers to write (U.S. House of Representatives, U.S. Senate, State House of Representatives, State Senate, or all matching offices) and whether they want a reply.

## Step 2. Look up exact offices

If shell access and Node.js 20+ are available and `../call-congress/scripts/lookup-congress.mjs` exists, run it with `--address` to look up U.S. House, U.S. Senate, State House, and State Senate together:

```bash
node ../call-congress/scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --json
```

Filter to specific chambers with `--chamber` (`all`, `house`, `senate`, `state-house`, `state-senate`, `federal`, or `state`):

```bash
node ../call-congress/scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --chamber house --json
node ../call-congress/scripts/lookup-congress.mjs --address "STREET, CITY, STATE ZIP" --chamber state-house --json
```

Otherwise, use web search or guide the user to official directories:

- U.S. House of Representatives lookup at `https://www.house.gov/representatives/find-your-representative`
- U.S. Senate lookup at `https://www.senate.gov/senators/senators-contact.htm`
- State House of Representatives and State Senate lookup at `https://openstates.org/find_your_legislator/`
- U.S. Capitol Switchboard at `(202) 224-3121`

Confirm the exact U.S. House Representative, both U.S. Senators, State House Representative, and State Senator, plus each official's contact form URL, direct `.gov` email address if published, and phone number.

## Step 3. Draft the message and stop for approval

Draft one message per office in the user's own words. Avoid generic form-letter language, because correspondence systems group identical copy-pasted text together and assign less weight to mass templates than personal messages.

Follow this structure:

1. Clear subject line naming the bill number or topic and the user's stance.
2. First sentence stating the exact ask (for example, "Please vote yes on H.R. 1234" or "Please cosponsor S. 567").
3. Two to four sentences giving the user's personal or local reason in their own voice.
4. Constituent signature block with full name, street address, city, state, ZIP code, email, and phone number.

Show the draft and exact recipients to the user. STOP for explicit user approval before filling forms or sending anything.

## Step 4. Deliver through the 3-tier ladder

Inspect which tools are available in your current environment and use the highest tier that applies.

### Tier 1. Browser automation available

If you have browser tools (such as Playwright, Chrome DevTools, or a built-in browser agent):

1. Open each official `.house.gov`, `.senate.gov`, or state legislature contact form URL.
2. Enter the constituent's address, ZIP code, contact fields, topic dropdown, subject, and approved message body.
3. STOP before any CAPTCHA, human verification widget, or final Submit button. Never attempt to solve or bypass a CAPTCHA.
4. Tell the user the form is filled and ready for them to review, complete verification, and click Submit.

### Tier 2. Email, SMS, or fax tool available

Most members of the U.S. Congress do not publish direct public email addresses for general constituent mail. State House representatives and State Senators often publish direct `.gov` email addresses, which `lookup-congress.mjs --address` returns in each state official's `email` field. Where a direct office `.gov` email, a configured Resistbot channel (`https://resist.bot`, SMS to `50409`, or Resistbot's authenticated email/messaging gateways), or a fax bridge is available:

1. Show the exact destination, sender, and message text.
2. Wait for explicit confirmation from the user.
3. Send the message and report any confirmation receipt or delivery ID.

### Tier 3. Text-only chat (no external tools)

When you cannot browse or send messages directly, output a clean field-by-field copy-ready packet for each official:

- Official name, chamber, and direct `.gov` email address or contact form URL.
- Suggested topic dropdown category.
- Subject line.
- Copy-ready message body.
- Constituent address and contact block.
- An optional 30-second phone script with the office's D.C., capitol, and local numbers in case the user prefers to call directly.
