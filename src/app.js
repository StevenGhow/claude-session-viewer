'use strict';

const blessed = require('blessed');
const { loadAllSessions, reloadSession } = require('./core/session-manager');
const { watchSessions } = require('./core/file-watcher');
const { findTmuxSessionForCwd, switchToTmuxSession, sendKeysToSession } = require('./utils/tmux');
const { createSessionList } = require('./ui/session-list');
const { createMessageView } = require('./ui/message-view');
const { createStatusBar } = require('./ui/status-bar');
const { createTaskPanel } = require('./ui/task-panel');
const { createActionPopup } = require('./ui/action-popup');

// Re-evaluate states every 5s so EXECUTING → NEEDS_APPROVAL is caught without a file change
const STATE_REFRESH_INTERVAL_MS = 5000;

// Height (in rows) of the Tasks & Agents panel at the bottom-right
const TASK_PANEL_H = 14;

function escapeMarkup(str) {
  return String(str).replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

function run() {
  // ── Screen ────────────────────────────────────────────────────────────────
  const screen = blessed.screen({
    smartCSR:    true,
    title:       'claude-session-viewer',
    fullUnicode: true,
    dockBorders: true,
  });

  // ── Layout ────────────────────────────────────────────────────────────────
  const LIST_WIDTH = 42;

  const header = blessed.box({
    top: 0, left: 0, width: '100%', height: 1,
    tags:  true,
    style: { fg: 'white', bg: 'black' },
    content: '{bold}{cyan-fg} claude-session-viewer{/cyan-fg}{/bold}  {grey-fg}v0.1.0  ~/.claude/projects/{/grey-fg}',
  });

  const sessionList = createSessionList(screen, {
    top:    1, left: 0,
    width:  LIST_WIDTH,
    height: '100%-3',
  });

  // Right side: split vertically into messages (top) and tasks (bottom)
  // Formula: messageView height = 100% - 3(header+status+buf) - TASK_PANEL_H
  //          taskPanel top      = 100% - 2(status+buf)         - TASK_PANEL_H
  const messageView = createMessageView(screen, {
    top:    1,
    left:   LIST_WIDTH,
    width:  `100%-${LIST_WIDTH}`,
    height: `100%-${3 + TASK_PANEL_H}`,
  });

  const taskPanel = createTaskPanel(screen, {
    top:    `100%-${2 + TASK_PANEL_H}`,
    left:   LIST_WIDTH,
    width:  `100%-${LIST_WIDTH}`,
    height: TASK_PANEL_H,
  });

  const statusBar = createStatusBar(screen, {
    bottom: 0, left: 0,
    width:  '100%', height: 1,
  });

  const actionPopup = createActionPopup(screen);

  screen.append(header);
  screen.append(sessionList.widget);
  screen.append(messageView.widget);
  screen.append(taskPanel.widget);
  screen.append(statusBar.widget);

  // ── State ─────────────────────────────────────────────────────────────────
  let sessions    = [];
  let selectedIdx = 0;
  let focusedPanel = 'list'; // 'list' | 'messages' | 'tasks'

  // Tracks previous state per sessionId to detect transitions.
  const prevStateMap = new Map();
  // Sessions currently in ASKING / NEEDS_APPROVAL — shown in the popup.
  const needsAttentionMap = new Map();
  // Sessions already surfaced in the popup for their current state entry.
  // Cleared when a session leaves ASKING/NEEDS_APPROVAL so re-entry re-triggers.
  const notifiedSet = new Set();

  function getSelected() {
    return sessions[selectedIdx] || null;
  }

  // ── Render helpers ────────────────────────────────────────────────────────

  function renderList() {
    sessionList.render(sessions, selectedIdx);
  }

  function renderMessages() {
    messageView.render(getSelected());
  }

  function renderTasks() {
    taskPanel.render(sessions);
  }

  /**
   * Update status bar to reflect the selected session's state.
   * When ASKING: shows the question + reply hint.
   * When NEEDS_APPROVAL: shows a warning.
   * Otherwise: shows default key hints.
   */
  function renderStatusBar() {
    const session = getSelected();
    if (session && session.state === 'ASKING' && session.stateDetail) {
      const q = escapeMarkup(session.stateDetail.slice(0, 55));
      statusBar.setMessage(
        `{magenta-fg}❓ ${q}{/magenta-fg}  {yellow-fg}i{/yellow-fg}=reply  {yellow-fg}t{/yellow-fg}=tmux`
      );
    } else if (session && session.state === 'NEEDS_APPROVAL' && session.stateDetail) {
      const t = escapeMarkup(session.stateDetail.slice(0, 55));
      statusBar.setMessage(
        `{yellow-fg}⚠ Awaiting approval: ${t}{/yellow-fg}  {yellow-fg}t{/yellow-fg}=switch to approve`
      );
    } else {
      statusBar.setDefault();
    }
  }

  function renderAll() {
    renderList();
    renderMessages();
    renderTasks();
    renderStatusBar();
  }

  // ── Attention / popup logic ───────────────────────────────────────────────

  const ATTENTION_STATES = new Set(['ASKING', 'NEEDS_APPROVAL']);

  /**
   * Build the popup callbacks object.  Defined as a function so it always
   * closes over the latest `focusedPanel` / widget references.
   */
  function popupCallbacks() {
    return {
      onReply(session) {
        actionPopup.hide();
        // Restore focus to list so openReplyBox behaves correctly
        focusedPanel = 'list';
        sessionList.widget.focus();
        openReplyBox(session, () => {
          // After reply, re-show popup if more sessions still need attention
          const remaining = [...needsAttentionMap.values()];
          if (remaining.length > 0) {
            actionPopup.show(remaining, popupCallbacks());
          }
        });
      },
      onTmux(session) {
        if (!session.cwd) {
          statusBar.setMessage('{red-fg}No cwd info for this session.{/red-fg}', 3000);
          return;
        }
        const tmuxSession = findTmuxSessionForCwd(session.cwd);
        if (!tmuxSession) {
          statusBar.setMessage(
            `{yellow-fg}No tmux session found for: ${escapeMarkup(session.cwd)}{/yellow-fg}`, 3000
          );
          return;
        }
        statusBar.setMessage(`{green-fg}Switching to tmux: ${escapeMarkup(tmuxSession)}{/green-fg}`, 2000);
        switchToTmuxSession(tmuxSession);
        // Remove this session from popup; it will still remain in needsAttentionMap
        // but we snooze it by marking notified so the popup doesn't auto-reopen.
        notifiedSet.add(session.sessionId);
        const remaining = [...needsAttentionMap.values()].filter(
          s => !notifiedSet.has(s.sessionId)
        );
        if (remaining.length === 0) {
          actionPopup.hide();
          focusedPanel = 'list';
          sessionList.widget.focus();
        } else {
          actionPopup.update([...needsAttentionMap.values()].filter(
            s => !notifiedSet.has(s.sessionId)
          ));
        }
      },
      onDismiss() {
        // Snooze all currently shown sessions so they don't auto-reopen
        for (const id of needsAttentionMap.keys()) notifiedSet.add(id);
        focusedPanel = 'list';
        sessionList.widget.focus();
      },
    };
  }

  /**
   * Called after every sessions update.  Detects state transitions into/out of
   * ASKING / NEEDS_APPROVAL and shows or updates the popup as needed.
   */
  function checkAttention() {
    let hasNew = false;

    for (const session of sessions) {
      const id = session.sessionId;
      const prev = prevStateMap.get(id);
      const curr = session.state;

      if (ATTENTION_STATES.has(curr)) {
        needsAttentionMap.set(id, session);
        if (!ATTENTION_STATES.has(prev)) {
          // Freshly entered — allow popup to surface it again
          notifiedSet.delete(id);
          hasNew = true;
        } else if (prev !== curr) {
          // Transitioned within attention states (e.g. ASKING → NEEDS_APPROVAL);
          // re-surface so the popup detail line is refreshed (fix #6).
          hasNew = true;
        }
        // (session data already updated above via needsAttentionMap.set)
      } else {
        if (needsAttentionMap.has(id)) {
          needsAttentionMap.delete(id);
          notifiedSet.delete(id);
        }
      }

      prevStateMap.set(id, curr);
    }

    // Remove stale sessions no longer in the list
    for (const id of [...needsAttentionMap.keys()]) {
      if (!sessions.find(s => s.sessionId === id)) {
        needsAttentionMap.delete(id);
        notifiedSet.delete(id);
      }
    }

    const attentionList = [...needsAttentionMap.values()];

    if (actionPopup.isVisible()) {
      // Filter to sessions not snoozed via tmux-switch
      const visible = attentionList.filter(s => !notifiedSet.has(s.sessionId));
      actionPopup.update(visible.length > 0 ? visible : []);
      return;
    }

    if (hasNew) {
      const toShow = attentionList.filter(s => !notifiedSet.has(s.sessionId));
      if (toShow.length > 0) {
        for (const s of toShow) notifiedSet.add(s.sessionId);
        actionPopup.show(toShow, popupCallbacks());
      }
    }
  }

  // ── Load sessions ─────────────────────────────────────────────────────────

  function loadAndRender() {
    sessions = loadAllSessions();
    if (!sessions[selectedIdx] && sessions.length > 0) selectedIdx = 0;
    renderAll();
    checkAttention();
  }

  // ── File watcher ──────────────────────────────────────────────────────────

  function handleFileChange({ filePath, projectFolder }) {
    const updated = reloadSession(filePath, projectFolder);
    if (!updated) return;

    const idx = sessions.findIndex(s => s.filePath === filePath);
    if (idx === -1) {
      loadAndRender();
      return;
    }

    const selectedId = sessions[selectedIdx] && sessions[selectedIdx].sessionId;
    sessions[idx] = updated;

    // Re-sort to keep priority order
    sessions = sortSessions(sessions);

    // Restore selection index after sort
    if (selectedId) {
      const newIdx = sessions.findIndex(s => s.sessionId === selectedId);
      if (newIdx !== -1) selectedIdx = newIdx;
    }

    renderAll();
    checkAttention();
  }

  // ── Sort helper ───────────────────────────────────────────────────────────

  const STATE_PRIORITY = { STREAMING: 0, EXECUTING: 1, NEEDS_APPROVAL: 2, ASKING: 3, WAITING: 4, IDLE: 5 };

  function sortSessions(list) {
    return [...list].sort((a, b) => {
      const pa = STATE_PRIORITY[a.state] ?? 5;
      const pb = STATE_PRIORITY[b.state] ?? 5;
      if (pa !== pb) return pa - pb;
      return b.mtimeMs - a.mtimeMs;
    });
  }

  // ── Periodic state refresh ────────────────────────────────────────────────

  const stateRefreshTimer = setInterval(() => {
    const selectedId = sessions[selectedIdx] && sessions[selectedIdx].sessionId;
    sessions = sortSessions(sessions);
    if (selectedId) {
      const newIdx = sessions.findIndex(s => s.sessionId === selectedId);
      if (newIdx !== -1) selectedIdx = newIdx;
    }
    renderList();
    renderStatusBar(); // ASKING time keeps counting — refresh hint
    checkAttention();
  }, STATE_REFRESH_INTERVAL_MS);

  // ── Keyboard: session list panel ──────────────────────────────────────────

  sessionList.widget.key(['up', 'k'], () => {
    if (selectedIdx > 0) { selectedIdx--; renderAll(); }
  });

  sessionList.widget.key(['down', 'j'], () => {
    if (selectedIdx < sessions.length - 1) { selectedIdx++; renderAll(); }
  });

  sessionList.widget.key('enter', () => {
    messageView.resetScroll();
    focusedPanel = 'messages';
    messageView.widget.focus();
    renderMessages();
  });

  sessionList.widget.key('a', () => {
    focusedPanel = 'tasks';
    taskPanel.widget.focus();
    screen.render();
  });

  sessionList.widget.key('t', () => {
    const session = getSelected();
    if (!session || !session.cwd) {
      statusBar.setMessage('{red-fg}No cwd info for this session.{/red-fg}', 3000);
      return;
    }
    const tmuxSession = findTmuxSessionForCwd(session.cwd);
    if (!tmuxSession) {
      statusBar.setMessage(`{yellow-fg}No tmux session found for: ${escapeMarkup(session.cwd)}{/yellow-fg}`, 3000);
      return;
    }
    statusBar.setMessage(`{green-fg}Switching to tmux: ${escapeMarkup(tmuxSession)}{/green-fg}`, 2000);
    switchToTmuxSession(tmuxSession);
  });

  // ── Quick reply (i) ───────────────────────────────────────────────────────
  // Available in list panel; sends text to the session via tmux send-keys.

  function openReplyBox(session, onComplete) {
    if (!session) {
      statusBar.setMessage('{yellow-fg}No session selected.{/yellow-fg}', 2000);
      return;
    }
    if (session.state !== 'ASKING' && session.state !== 'WAITING' && session.state !== 'NEEDS_APPROVAL') {
      statusBar.setMessage(
        '{yellow-fg}Reply available for ASKING / WAITING / NEEDS_APPROVAL sessions only.{/yellow-fg}', 2500
      );
      return;
    }

    const question  = session.stateDetail || '';
    const labelText = question
      ? ` Reply — ${question.slice(0, 48)} `
      : ' Quick Reply ';

    const inputBox = blessed.textbox({
      parent:       screen,
      top:          'center',
      left:         'center',
      width:        '80%',
      height:       5,
      tags:         true,
      keys:         true,
      mouse:        true,
      inputOnFocus: true,
      border:       { type: 'line', fg: 'cyan' },
      label:        labelText,
      style: {
        fg:     'white',
        border: { fg: 'cyan' },
      },
    });

    inputBox.focus();
    screen.render();

    inputBox.on('submit', (value) => {
      inputBox.destroy();
      screen.render();

      const reply = (value || '').trim();
      if (!reply) {
        sessionList.widget.focus();
        return;
      }

      if (!session.cwd) {
        statusBar.setMessage('{red-fg}No cwd — cannot locate tmux pane.{/red-fg}', 3000);
        sessionList.widget.focus();
        return;
      }

      const tmuxSession = findTmuxSessionForCwd(session.cwd);
      if (!tmuxSession) {
        statusBar.setMessage(
          `{yellow-fg}No tmux session found. Press t to switch manually.{/yellow-fg}`, 3000
        );
      } else {
        const ok = sendKeysToSession(tmuxSession, reply);
        if (ok) {
          statusBar.setMessage(
            `{green-fg}✓ Reply sent via tmux (${escapeMarkup(tmuxSession)}){/green-fg}`, 3000
          );
        } else {
          statusBar.setMessage('{red-fg}tmux send-keys failed.{/red-fg}', 3000);
        }
      }

      focusedPanel = 'list';
      sessionList.widget.focus();
      if (onComplete) onComplete();
    });

    inputBox.on('cancel', () => {
      inputBox.destroy();
      screen.render();
      focusedPanel = 'list';
      sessionList.widget.focus();
      if (onComplete) onComplete();
    });
  }

  sessionList.widget.key('i', () => openReplyBox(getSelected()));

  // ── Keyboard: message panel ───────────────────────────────────────────────

  // Note: 'q' intentionally excluded here — it's a global screen key (quit).
  // Mixing it with a widget-level handler would fire both: return-to-list AND quit.
  messageView.widget.key(['escape', 'left', 'h'], () => {
    focusedPanel = 'list';
    sessionList.widget.focus();
  });

  messageView.widget.key('g', () => {
    messageView.widget.setScrollPerc(0);
    screen.render();
  });

  messageView.widget.key('G', () => {
    messageView.widget.setScrollPerc(100);
    screen.render();
  });

  // Allow i and t from the message panel too (common action after reading context)
  messageView.widget.key('i', () => openReplyBox(getSelected()));
  messageView.widget.key('t', () => {
    const session = getSelected();
    if (!session || !session.cwd) {
      statusBar.setMessage('{red-fg}No cwd info for this session.{/red-fg}', 3000);
      return;
    }
    const tmuxSession = findTmuxSessionForCwd(session.cwd);
    if (!tmuxSession) {
      statusBar.setMessage(`{yellow-fg}No tmux session found for: ${escapeMarkup(session.cwd)}{/yellow-fg}`, 3000);
      return;
    }
    statusBar.setMessage(`{green-fg}Switching to tmux: ${escapeMarkup(tmuxSession)}{/green-fg}`, 2000);
    switchToTmuxSession(tmuxSession);
  });

  // ── Keyboard: task panel ──────────────────────────────────────────────────

  taskPanel.widget.key(['escape', 'left', 'h'], () => {
    focusedPanel = 'list';
    sessionList.widget.focus();
    screen.render();
  });

  // Allow i from the task panel (user sees ASKING session in panel, wants to reply immediately)
  taskPanel.widget.key('i', () => openReplyBox(getSelected()));

  // ── Global keys ───────────────────────────────────────────────────────────

  screen.key('tab', () => {
    // Don't cycle panels while the attention popup owns focus (fix #11)
    if (actionPopup.isVisible()) return;
    if (focusedPanel === 'list') {
      focusedPanel = 'messages';
      messageView.widget.focus();
    } else if (focusedPanel === 'messages') {
      focusedPanel = 'tasks';
      taskPanel.widget.focus();
    } else {
      focusedPanel = 'list';
      sessionList.widget.focus();
    }
    screen.render();
  });

  screen.key('r', () => {
    // Don't trigger reload while popup is open — 'r' is also the reply key (fix #11)
    if (actionPopup.isVisible()) return;
    statusBar.setMessage('{cyan-fg}Reloading...{/cyan-fg}', 1500);
    loadAndRender();
  });

  screen.key(['q', 'C-c'], () => {
    watcher.close();
    clearInterval(stateRefreshTimer);
    screen.destroy();
    process.exit(0);
  });

  // ── Init ──────────────────────────────────────────────────────────────────

  loadAndRender();
  sessionList.widget.focus();

  const watcher = watchSessions(handleFileChange);

  screen.render();
}

module.exports = { run };
