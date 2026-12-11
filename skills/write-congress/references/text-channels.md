# Legislative text correspondence channels

This reference explains how U.S. House, U.S. Senate, and state legislative offices process written messages and how to choose the most reliable text channel.

## How offices filter and tally written messages

Most Congressional offices run correspondence management systems such as Intranet Quorum (IQ) or Fireside21. Many state legislatures use similar constituent tracking tools.

- Residency checks happen first. Official `.house.gov` and `.senate.gov` forms verify that the street address and 5-digit ZIP (or ZIP+4) sit inside the member's district or state. Non-constituent messages are usually discarded or redirected.
- Unique personal letters carry more weight than mass templates. Correspondence software batches identical form letters automatically. Keeping a constituent's own phrasing and local context makes the message stand out to legislative staff.
- Stick to one bill or issue per submission. Staffers tag each incoming message to a single legislative topic code and draft batch replies by topic. Mixing three unrelated bills into one message often delays logging or leaves two topics untallied.

## Official webforms

Official webforms on `.house.gov`, `.senate.gov`, and official state legislature portals are the highest-signal written channel because they feed straight into the office's correspondence database with verified residency metadata.

Typical required fields:

- Prefix, first name, last name.
- Street address, city, state, and 5-digit ZIP code.
- Email address and phone number.
- Topic dropdown selection.
- Subject line and message body (many forms cap messages around 2,000 to 5,000 characters).
- CAPTCHA or anti-bot verification before submission.

Never attempt to bypass a CAPTCHA. Fill all form fields, pause, and let the constituent review the entries, complete verification, and submit.

## Published state office emails

Unlike federal members of Congress, many state representatives and state senators publish an office email address for constituent mail.

- Published state office emails do not always end in `.gov`. Several state legislatures use `.state.<xx>.us`, `.us`, `.org`, or other official state-managed domains (for example, `senate.mn` or `palegis.us`), and some part-time legislators publish a personal or business email address in the official legislature directory.
- Always take the email address directly from `lookup-congress.mjs` or an official state legislature directory page opened in the current session. Never guess an email pattern from a legislator's name.
- Show the exact recipient email address to the user and get explicit confirmation before sending any email.

## Third-party civic delivery gateways

When a constituent prefers not to fill multiple webforms manually, third-party civic delivery services can route constituent messages to legislative offices:

- Resistbot (`https://resist.bot`) accepts messages through SMS (`50409`), Apple Messages, Telegram, Messenger, or WhatsApp and delivers them electronically or by postal mail to federal offices and selected state offices.
- Democracy.io (`https://democracy.io`, operated by the Electronic Frontier Foundation) lets constituents write one message in a browser and submit it to their U.S. House Representative and both U.S. Senators together.

Always confirm with the user before sending anything through a third-party gateway, because those services require the user's real contact details and consent under each service's terms and privacy policy.

## Postal mail and fax fallback

- Physical mail to Washington D.C. offices passes through off-site security screening, which often adds 2 to 4 weeks of delay. Mail sent to a local district or state office arrives much faster.
- Fax lines still exist in some House, Senate, and state offices, though many offices have retired public fax numbers in favor of webforms. Check the member's official website before sending a fax.
- If a vote is happening within 48 hours, phone calls reach legislative staff faster than written correspondence. Pair a short webform note with a phone call when timing is tight.
