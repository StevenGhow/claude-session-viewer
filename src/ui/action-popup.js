'use strict';

const blessed = require('blessed');
const { getStateDisplay } = require('../core/state-detector');

function escapeMarkup(str) {
  return String(str).replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

/**
 * Centered attention popup that lists ALL sessions currently in ASKING or
 * NEEDS_APPROVAL state.  Automatically shown when a new session enters one of
 * those states; auto-updates when the list changes.
 *
 * Callbacks received via show():
 *   onReply(session)   — user chose to reply in-TUI (opens reply textbox)
 *   onTmux(session)    — user chose to switch to that session's tmux window
 *   onDismiss()        — user dismissed the popup (Esc)
 */
function createActionPopup(screen) {
  let visible = false;
  let sessions = [];
  let selectedIdx = 0;
  let cbs = {};

  // ── Widgets ───────────────────────────────────────────────────────────────

  // Semi-transparent dimming layer behind the popup
  const overlay = blessed.box({
    top: 0, left: 0, width: '100%', height: '100%',
    style: { bg: 'black' },
    transparent: true,
  });

  const popup = blessed.box({
    top: 'center',
    left: 'center',
    width: '72%',
    // height set dynamically in _refresh()
    tags: true,
    keys: true,
    mouse: true,
    border: { type: 'line' },
    label: ' ⚡ Sessions Needing Attention ',
    style: {
      fg: 'white',
      bg: 'black',
      border: { fg: 'cyan' },
      label: { fg: 'cyan', bold: true },
    },
    padding: { left: 1, right: 1, top: 0, bottom: 0 },
  });

  // ── Content builder ───────────────────────────────────────────────────────

  function _buildLines() {
    const lines = [];

    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i];
      const display = getStateDisplay(s.state);
      const isSel = i === selectedIdx;
      const arrow = isSel ? '{bold}{cyan-fg}►{/cyan-fg}{/bold}' : ' ';
      const badge = `{${display.color}-fg}${display.badge}{/${display.color}-fg}`;
      const nameRaw = (s.slug || s.projectName || s.sessionId.slice(0, 8)).slice(0, 28);
      const name = isSel
        ? `{bold}{white-fg}${escapeMarkup(nameRaw)}{/white-fg}{/bold}`
        : `{white-fg}${escapeMarkup(nameRaw)}{/white-fg}`;
      const stateTag = `{${display.color}-fg}[${display.label}]{/${display.color}-fg}`;

      lines.push(`${arrow} ${badge} ${name}  ${stateTag}`);

      // Detail line (question or tool name)
      if (s.stateDetail) {
        const icon = s.state === 'ASKING' ? '{magenta-fg}❓{/magenta-fg}' : '{yellow-fg}⚠{/yellow-fg}';
        const detail = escapeMarkup(s.stateDetail.slice(0, 62));
        lines.push(`     ${icon} {grey-fg}${detail}{/grey-fg}`);
      }

      // Resume command — only for the focused row
      if (isSel) {
        lines.push(`     {grey-fg}claude -r ${escapeMarkup(s.sessionId)}{/grey-fg}`);
      }

      lines.push(''); // blank gap between entries
    }

    // Action hints
    lines.push('{grey-fg}' + '─'.repeat(60) + '{/grey-fg}');
    lines.push(
      ' {cyan-fg}↑↓ / jk{/cyan-fg} select  ' +
      '{green-fg}Enter / r{/green-fg} reply  ' +
      '{yellow-fg}t{/yellow-fg} tmux  ' +
      '{grey-fg}Esc{/grey-fg} dismiss'
    );

    return lines;
  }

  function _refresh() {
    if (!visible) return;

    const lines = _buildLines();
    // 2 border rows + lines content; cap between 10 and 28
    const h = Math.min(Math.max(lines.length + 2, 10), 28);
    popup.height = h;

    popup.setContent(lines.join('\n'));
    screen.render();
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Show (or re-show) the popup with the given session list.
   * @param {Array}  newSessions  Sessions in ASKING / NEEDS_APPROVAL.
   * @param {Object} callbacks    { onReply, onTmux, onDismiss }
   */
  function show(newSessions, callbacks) {
    sessions = newSessions;
    cbs = callbacks || {};
    selectedIdx = 0;
    visible = true;

    screen.append(overlay);
    screen.append(popup);
    popup.focus();
    _refresh();
  }

  /**
   * Update the session list while popup is already visible.
   * Automatically hides if the list becomes empty.
   */
  function update(newSessions) {
    if (!visible) return;
    sessions = newSessions;
    if (sessions.length === 0) {
      hide();
      return;
    }
    if (selectedIdx >= sessions.length) selectedIdx = sessions.length - 1;
    _refresh();
  }

  function hide() {
    if (!visible) return;
    visible = false;
    overlay.detach();
    popup.detach();
    screen.render();
  }

  function isVisible() { return visible; }

  function getSelected() { return sessions[selectedIdx] || null; }

  // ── Keyboard ──────────────────────────────────────────────────────────────

  popup.key(['up', 'k'], () => {
    if (selectedIdx > 0) { selectedIdx--; _refresh(); }
  });

  popup.key(['down', 'j'], () => {
    if (selectedIdx < sessions.length - 1) { selectedIdx++; _refresh(); }
  });

  popup.key(['enter', 'r'], () => {
    const s = getSelected();
    if (s && cbs.onReply) cbs.onReply(s);
  });

  popup.key('t', () => {
    const s = getSelected();
    if (s && cbs.onTmux) cbs.onTmux(s);
  });

  popup.key(['escape', 'q'], () => {
    hide();
    if (cbs.onDismiss) cbs.onDismiss();
  });

  return { show, update, hide, isVisible };
}

module.exports = { createActionPopup };
