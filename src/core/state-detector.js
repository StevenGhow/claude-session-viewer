'use strict';

/**
 * Session states:
 *   STREAMING       - Claude is actively generating (stop_reason null)
 *   EXECUTING       - Tool is running, waiting for result (stop_reason tool_use, recent mtime)
 *   NEEDS_APPROVAL  - Tool waiting for user permission (stop_reason tool_use, stale mtime)
 *   ASKING          - Claude used AskUserQuestion, waiting for human answer
 *   WAITING         - Claude finished (end_turn), ready for next user input
 *   IDLE            - No recent activity
 */
const STATES = {
  STREAMING: 'STREAMING',
  EXECUTING: 'EXECUTING',
  NEEDS_APPROVAL: 'NEEDS_APPROVAL',
  ASKING: 'ASKING',
  WAITING: 'WAITING',
  IDLE: 'IDLE',
};

const TOOL_EXECUTING_THRESHOLD_MS = 30 * 1000;   // < 30s = tool still running
const IDLE_THRESHOLD_MS = 5 * 60 * 1000;          // > 5min = idle

/**
 * Determine the state of a session from its raw events and file mtime.
 *
 * @param {Array}  events   - raw events from parseJsonlFile
 * @param {number} mtimeMs  - file modification time in milliseconds
 * @returns {{ state: string, detail: string|null }}
 */
function detectState(events, mtimeMs) {
  const now = Date.now();

  // Use whichever is newer: file mtime or the timestamp on the last event.
  // This prevents falsely marking a session as IDLE just because the OS
  // delayed flushing the write — the event data itself carries the true time (fix #7).
  let lastEventTs = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].timestamp) {
      lastEventTs = new Date(events[i].timestamp).getTime();
      break;
    }
  }
  const effectiveMtime = Math.max(mtimeMs, lastEventTs);
  const ageMs = now - effectiveMtime;

  // Find last assistant event with content
  let lastAssistant = null;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'assistant' && events[i].message && Array.isArray(events[i].message.content)) {
      lastAssistant = events[i];
      break;
    }
  }

  if (!lastAssistant) {
    return { state: ageMs < IDLE_THRESHOLD_MS ? STATES.WAITING : STATES.IDLE, detail: null };
  }

  const stopReason = lastAssistant.message.stop_reason;

  // Check if streaming: stop_reason is null (still being written)
  if (stopReason === null) {
    return { state: STATES.STREAMING, detail: null };
  }

  if (stopReason === 'tool_use') {
    const toolUses = lastAssistant.message.content.filter(c => c.type === 'tool_use');
    const assistantIdx = events.indexOf(lastAssistant);

    // Collect all tool_result IDs that appear AFTER this assistant message (fix #5)
    const resultIdsAfter = new Set();
    for (const evt of events.slice(assistantIdx + 1)) {
      if (evt.type !== 'user' || !Array.isArray(evt.message && evt.message.content)) continue;
      for (const c of evt.message.content) {
        if (c.type === 'tool_result') resultIdsAfter.add(c.tool_use_id);
      }
    }

    // Only consider tools whose result hasn't arrived yet
    const pendingTools = toolUses.filter(t => !resultIdsAfter.has(t.id));

    if (pendingTools.length > 0) {
      // AskUserQuestion takes priority regardless of position (fix #5)
      const pendingAsk = pendingTools.find(t => t.name === 'AskUserQuestion');
      if (pendingAsk) {
        const question = pendingAsk.input && pendingAsk.input.question;
        return { state: STATES.ASKING, detail: question || null };
      }

      const lastPendingTool = pendingTools[pendingTools.length - 1];

      // Use the assistant event's own timestamp for the age calculation so that
      // file-mtime lag doesn't cause a fast-running tool to flip to NEEDS_APPROVAL
      // before its 30-second budget is actually exhausted (fix #3).
      const toolCallTs = lastAssistant.timestamp
        ? new Date(lastAssistant.timestamp).getTime()
        : mtimeMs;
      const toolAgeMs = now - toolCallTs;

      if (toolAgeMs < TOOL_EXECUTING_THRESHOLD_MS) {
        return { state: STATES.EXECUTING, detail: lastPendingTool.name };
      }
      return { state: STATES.NEEDS_APPROVAL, detail: lastPendingTool.name };
    }
  }

  if (stopReason === 'end_turn') {
    // Check if there's a user message after the last assistant message
    const assistantIdx = events.indexOf(lastAssistant);
    const hasUserAfter = events.slice(assistantIdx + 1).some(
      evt => evt.type === 'user' && !evt.isMeta && evt.message
    );

    if (!hasUserAfter) {
      if (ageMs > IDLE_THRESHOLD_MS) return { state: STATES.IDLE, detail: null };
      return { state: STATES.WAITING, detail: null };
    }
  }

  if (ageMs > IDLE_THRESHOLD_MS) return { state: STATES.IDLE, detail: null };
  return { state: STATES.WAITING, detail: null };
}

/**
 * Return display properties for each state.
 */
function getStateDisplay(state) {
  const map = {
    [STATES.STREAMING]:      { badge: '●', color: 'green',   label: 'STREAMING',  blink: true  },
    [STATES.EXECUTING]:      { badge: '●', color: 'cyan',    label: 'EXECUTING',  blink: false },
    [STATES.NEEDS_APPROVAL]: { badge: '!', color: 'yellow',  label: 'APPROVAL?',  blink: true  },
    [STATES.ASKING]:         { badge: '?', color: 'magenta', label: 'ASKING',     blink: true  },
    [STATES.WAITING]:        { badge: '~', color: 'blue',    label: 'WAITING',    blink: false },
    [STATES.IDLE]:           { badge: '○', color: 'grey',    label: 'IDLE',       blink: false },
  };
  return map[state] || map[STATES.IDLE];
}

module.exports = { STATES, detectState, getStateDisplay };
