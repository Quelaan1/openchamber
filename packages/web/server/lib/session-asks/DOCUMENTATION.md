# Open questions of a session

Every session that waits for an answer in its chat carries the question in
`metadata.openchamber.asks`, so tabs, the sidebar, the Overview and the tray can
mark it without reading its messages.

- `asks.pages`: `{ id, title, at }`, the pages shown with `answerLater` that are
  still open, without those the user moved to Later, so a question set aside marks
  nothing. `openchamber-control/later-pages.ts` writes the whole list at every
  change and once at start. For a lead, `notifications/lead-question-notice.ts`
  also tells the user about these.
- `asks.replies`: `{ id, messageId, blocks, title, at }`, the UI blocks with a
  Button or a field in an agent's reply (`runtime.ts`). `blocks` holds the keys
  an answer can name (`uiBlockKey`, the same hash as
  `packages/ui/src/components/chat/uiBlocks/answer.ts`), one with and one without
  the closing newline.

## Rules for reply blocks

- A turn's end reads the messages back to the previous turn's end or to the
  user's own message, whichever is nearer. Stored questions from before that stay
  open, so a background turn does not hide them.
- An answer clears its block when it is queued, not when the turn ends: a lead
  can work for hours after it. A message the user typed clears all of them,
  because it is how most people answer without the buttons. A scheduled prompt or
  a message from another session does not.
- A question asked again under the same title counts once, as the newest. Leads
  repeat open questions after each background turn, and the older copies would
  otherwise stay marked after the answer.
- Only closed, top-level `openui-lang` fences count. Blocks the renderer recovers
  from a wrong label, and blocks of extensions, are not counted.
- A session with a parent is skipped: its questions go to the parent.
- At the first connection after a start, the 60 most recent open sessions of the
  last 14 days are read once, for turns that ended while the server was down.
- A fork starts without open questions (`fork-inheritance.ts`): the answers belong
  to the original's messages and pages.
