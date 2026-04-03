'use strict';

const blessed = require('blessed');
const { loadAllSessions, reloadSession } = require('./core/session-manager');
const { watchSessions } = require('./core/file-watcher');
const { findTmuxSessionForCwd, switchToTmuxSession } = require('./utils/tmux');
const { createSessionList } = require('./ui/session-list');
const { createMessageView } = require('./ui/message-view');
const { createStatusBar } = require('./ui/status-bar');

const STATE_REFRESH_INTERVAL_MS = 5000; // re-evaluate states every 5s (for EXECUTING → NEEDS_APPROVAL transition)

function run() {
  // ── Screen ────────────────────────────────────────────────────────────────
  const screen = blessed.screen({
    smartCSR: true,
    title: 'claude-session-viewer',
    fullUnicode: true,
    dockBorders: true,
  });

  // ── Layout ────────────────────────────────────────────────────────────────
  const LIST_WIDTH = 42;

  const header = blessed.box({
    top: 0, left: 0, width: '100%', height: 1,
    tags: true,
    style: { fg: 'white', bg: 'black' },
    content: '{bold}{cyan-fg} claude-session-viewer{/cyan-fg}{/bold}  {grey-fg}v0.1.0  ~/.claude/projects/{/grey-fg}',
  });

  const sessionList = createSessionList(screen, {
    top: 1, left: 0,
    width: LIST_WIDTH,
    height: '100%-3',
  });

  const messageView = createMessageView(screen, {
    top: 1, left: LIST_WIDTH,
    width: `100%-${LIST_WIDTH}`,
    height: '100%-3',
  });

  const statusBar = createStatusBar(screen, {
    bottom: 0, left: 0,
    width: '100%', height: 1,
  });

  screen.append(header);
  screen.append(sessionList.widget);
  screen.append(messageView.widget);
  screen.append(statusBar.widget);

  // ── State ─────────────────────────────────────────────────────────────────
  let sessions = [];
  let selectedIdx = 0;
  let focusedPanel = 'list'; // 'list' | 'messages'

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

  function renderAll() {
    renderList();
    renderMessages();
  }

  // ── Load sessions ─────────────────────────────────────────────────────────
  function loadAndRender() {
    sessions = loadAllSessions();
    // Preserve selection if possible
    const prevSession = sessions[selectedIdx];
    if (!prevSession && sessions.length > 0) selectedIdx = 0;
    renderAll();
  }

  // ── File watcher ──────────────────────────────────────────────────────────
  function handleFileChange({ filePath, projectFolder }) {
    const updated = reloadSession(filePath, projectFolder);
    if (!updated) return;

    const idx = sessions.findIndex(s => s.filePath === filePath);
    if (idx === -1) {
      // New session — full reload
      loadAndRender();
      return;
    }

    const wasSelected = idx === selectedIdx;
    sessions[idx] = updated;

    // Re-sort to keep priority order
    const selectedId = sessions[selectedIdx] && sessions[selectedIdx].sessionId;
    const statePriority = { STREAMING: 0, EXECUTING: 1, NEEDS_APPROVAL: 2, ASKING: 3, WAITING: 4, IDLE: 5 };
    sessions.sort((a, b) => {
      const pa = statePriority[a.state] ?? 5;
      const pb = statePriority[b.state] ?? 5;
      if (pa !== pb) return pa - pb;
      return b.mtimeMs - a.mtimeMs;
    });

    // Restore selection index after sort
    if (selectedId) {
      const newIdx = sessions.findIndex(s => s.sessionId === selectedId);
      if (newIdx !== -1) selectedIdx = newIdx;
    }

    renderList();
    if (wasSelected || sessions[selectedIdx].sessionId === updated.sessionId) {
      renderMessages();
    }
  }

  // ── Periodic state refresh ────────────────────────────────────────────────
  // EXECUTING → NEEDS_APPROVAL transitions happen by elapsed time, not file changes
  const stateRefreshTimer = setInterval(() => {
    const statePriority = { STREAMING: 0, EXECUTING: 1, NEEDS_APPROVAL: 2, ASKING: 3, WAITING: 4, IDLE: 5 };
    sessions.sort((a, b) => {
      const pa = statePriority[a.state] ?? 5;
      const pb = statePriority[b.state] ?? 5;
      if (pa !== pb) return pa - pb;
      return b.mtimeMs - a.mtimeMs;
    });
    renderList();
  }, STATE_REFRESH_INTERVAL_MS);

  // ── Keyboard: list panel ──────────────────────────────────────────────────
  sessionList.widget.key(['up', 'k'], () => {
    if (selectedIdx > 0) {
      selectedIdx--;
      renderAll();
    }
  });

  sessionList.widget.key(['down', 'j'], () => {
    if (selectedIdx < sessions.length - 1) {
      selectedIdx++;
      renderAll();
    }
  });

  sessionList.widget.key('enter', () => {
    messageView.resetScroll();
    focusedPanel = 'messages';
    messageView.widget.focus();
    renderMessages();
  });

  sessionList.widget.key('t', () => {
    const session = getSelected();
    if (!session || !session.cwd) {
      statusBar.setMessage('{red-fg}No cwd info for this session.{/red-fg}', 3000);
      return;
    }
    const tmuxSession = findTmuxSessionForCwd(session.cwd);
    if (!tmuxSession) {
      statusBar.setMessage(`{yellow-fg}No tmux session found for: ${session.cwd}{/yellow-fg}`, 3000);
      return;
    }
    statusBar.setMessage(`{green-fg}Switching to tmux: ${tmuxSession}{/green-fg}`, 2000);
    switchToTmuxSession(tmuxSession);
  });

  // ── Keyboard: message panel ───────────────────────────────────────────────
  messageView.widget.key(['escape', 'q', 'left', 'h'], () => {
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

  // ── Global keys ───────────────────────────────────────────────────────────
  screen.key('tab', () => {
    if (focusedPanel === 'list') {
      focusedPanel = 'messages';
      messageView.widget.focus();
    } else {
      focusedPanel = 'list';
      sessionList.widget.focus();
    }
    screen.render();
  });

  screen.key('r', () => {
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
