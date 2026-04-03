'use strict';

const blessed = require('blessed');
const { getStateDisplay } = require('../core/state-detector');
const { formatTokens } = require('../utils/token-counter');

// Lines per session entry: 1 main line + 1 slug line (always reserved) + 1 blank separator
const LINES_PER_SESSION = 3;

/**
 * Create the left-panel session list as a scrollable box.
 * Multi-line per session: folder name on line 1, slug on line 2.
 * Selection shown with ► arrow — no background color.
 */
function createSessionList(screen, options) {
  const box = blessed.box({
    ...options,
    keys: true,
    vi: true,
    mouse: true,
    tags: true,
    scrollable: true,
    alwaysScroll: true,
    scrollbar: {
      ch: '│',
      style: { fg: 'grey' },
    },
    border: { type: 'line', fg: 'grey' },
    label: ' Sessions ',
    padding: { left: 1 },
  });

  let sessions = [];
  let currentSelectedIdx = 0;

  function buildContent(newSessions, selectedIdx) {
    const lines = [];

    for (let i = 0; i < newSessions.length; i++) {
      const session = newSessions[i];
      const isSelected = i === selectedIdx;
      const display = getStateDisplay(session.state);
      const tokenStr = formatTokens(session.tokens.total);

      const arrow = isSelected ? '{bold}►{/bold}' : ' ';
      const badgeColor = display.color;
      const badge = `{${badgeColor}-fg}${display.badge}{/${badgeColor}-fg}`;

      // Line 1: ► ● folder-name  12.3k
      const folderName = session.projectName || session.sessionId.slice(0, 8);
      const nameStyle = isSelected
        ? `{bold}{white-fg}${folderName}{/white-fg}{/bold}`
        : `{white-fg}${folderName}{/white-fg}`;
      const tokenStyle = `{yellow-fg}${tokenStr}{/yellow-fg}`;
      lines.push(`${arrow} ${badge} ${nameStyle}  ${tokenStyle}`);

      // Line 2: slug (indented, grey) or blank
      if (session.slug) {
        const slugStyle = isSelected
          ? `{white-fg}  ${session.slug}{/white-fg}`
          : `{grey-fg}  ${session.slug}{/grey-fg}`;
        lines.push(`   ${slugStyle}`);
      } else {
        lines.push('');
      }

      // Line 3: blank separator
      lines.push('');
    }

    if (newSessions.length === 0) {
      lines.push('{grey-fg}  No sessions found.{/grey-fg}');
      lines.push('{grey-fg}  Is ~/.claude/projects/ empty?{/grey-fg}');
    }

    return lines.join('\n');
  }

  function scrollToSelected(selectedIdx) {
    const targetLine = selectedIdx * LINES_PER_SESSION;
    box.scrollTo(targetLine);
  }

  function render(newSessions, selectedIdx) {
    sessions = newSessions;
    currentSelectedIdx = selectedIdx;
    box.setContent(buildContent(newSessions, selectedIdx));
    scrollToSelected(selectedIdx);
    screen.render();
  }

  function getSessions() {
    return sessions;
  }

  function getSelectedSession() {
    return sessions[currentSelectedIdx] || null;
  }

  return { widget: box, render, getSessions, getSelectedSession };
}

module.exports = { createSessionList };
