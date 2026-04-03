'use strict';

const blessed = require('blessed');
const { getStateDisplay } = require('../core/state-detector');
const { STATUS_ICON } = require('../core/task-extractor');

function escapeMarkup(str) {
  return String(str).replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

/**
 * Create the bottom-right Tasks & Agents panel.
 *
 * Shows todos and agent calls for ALL active sessions, grouped by session.
 * Click on a session header line to fold / unfold that section.
 * Press Esc / left-arrow to return focus to the session list.
 */
function createTaskPanel(screen, options) {
  const box = blessed.box({
    ...options,
    scrollable:  true,
    alwaysScroll: true,
    tags:        true,
    keys:        true,
    mouse:       true,
    scrollbar: {
      ch:    '│',
      style: { fg: 'grey' },
    },
    border: { type: 'line', fg: 'grey' },
    label:   ' Tasks & Agents ',
    padding: { left: 1 },
  });

  // Session IDs whose sections are currently folded
  const foldedSessions = new Set();

  // Maps content-line-index → sessionId for header lines
  // Rebuilt on every render() call.
  let headerLineMap = {};

  let currentSessions = [];

  // ── Content builder ────────────────────────────────────────────────────────

  function buildContent(sessions) {
    const lines = [];
    headerLineMap = {};

    const relevant = sessions.filter(
      s => s.tasks && (s.tasks.todos.length > 0 || s.tasks.agents.length > 0)
    );

    if (relevant.length === 0) {
      lines.push('{grey-fg}  No TodoWrite tasks or Agent calls found.{/grey-fg}');
      lines.push('{grey-fg}  Tasks appear when sessions use TodoWrite or Agent tools.{/grey-fg}');
      return lines.join('\n');
    }

    for (const session of relevant) {
      const display   = getStateDisplay(session.state);
      const { todos, agents } = session.tasks;

      const totalItems = todos.length + agents.length;
      const doneCount  =
        todos.filter(t => t.status === 'completed').length +
        agents.filter(a => a.completed).length;

      const isFolded  = foldedSessions.has(session.sessionId);
      const arrow     = isFolded ? '▶' : '▼';
      const stateClr  = display.color;
      const badge     = `{${stateClr}-fg}${display.badge}{/${stateClr}-fg}`;
      const rawName   = session.slug || session.projectName || session.sessionId.slice(0, 8);
      const name      = escapeMarkup(rawName.slice(0, 22));
      const progress  = totalItems > 0
        ? `{grey-fg}[${doneCount}/${totalItems}]{/grey-fg}`
        : '';

      // Register this line as a clickable header
      headerLineMap[lines.length] = session.sessionId;
      lines.push(`{bold}${arrow}{/bold} ${badge} {bold}${name}{/bold} ${progress}`);

      if (!isFolded) {
        // ── ASKING: show the pending question prominently ──────────────────
        if (session.state === 'ASKING' && session.stateDetail) {
          const q = escapeMarkup(session.stateDetail.slice(0, 56));
          lines.push(`   {magenta-fg}❓ ${q}{/magenta-fg}`);
        }

        // ── NEEDS_APPROVAL: show the pending tool ─────────────────────────
        if (session.state === 'NEEDS_APPROVAL' && session.stateDetail) {
          const t = escapeMarkup(session.stateDetail.slice(0, 56));
          lines.push(`   {yellow-fg}⚠ Waiting approval: ${t}{/yellow-fg}`);
        }

        // ── Agent calls ───────────────────────────────────────────────────
        for (const agent of agents) {
          const icon  = agent.completed
            ? '{green-fg}✓{/green-fg}'
            : '{cyan-fg}⟳{/cyan-fg}';
          const type  = escapeMarkup(agent.subagentType.slice(0, 18));
          const desc  = escapeMarkup(agent.description.slice(0, 44));
          lines.push(`   ${icon} {yellow-fg}${type}{/yellow-fg}: {grey-fg}${desc}{/grey-fg}`);
        }

        // ── TodoWrite tasks ───────────────────────────────────────────────
        for (const todo of todos) {
          const icon  = STATUS_ICON[todo.status] || '☐';
          const color =
            todo.status === 'completed'   ? 'grey'  :
            todo.status === 'in_progress' ? 'cyan'  : 'white';
          const text  = escapeMarkup((todo.content || '').slice(0, 52));
          lines.push(`   {${color}-fg}${icon} ${text}{/${color}-fg}`);
        }

        lines.push(''); // blank separator between sessions
      }
    }

    return lines.join('\n');
  }

  function buildLabel(sessions) {
    const relevant = sessions.filter(
      s => s.tasks && (s.tasks.todos.length > 0 || s.tasks.agents.length > 0)
    );
    if (relevant.length === 0) return ' Tasks & Agents ';

    const total = relevant.reduce(
      (n, s) => n + s.tasks.todos.length + s.tasks.agents.length, 0
    );
    const done = relevant.reduce(
      (n, s) =>
        n +
        s.tasks.todos.filter(t => t.status === 'completed').length +
        s.tasks.agents.filter(a => a.completed).length,
      0
    );
    return ` Tasks & Agents [${done}/${total}] `;
  }

  // ── Click handler — fold / unfold ──────────────────────────────────────────

  box.on('click', (data) => {
    // Map terminal-row → content-line by subtracting box top + border row + scroll offset
    const scroll      = box.getScroll();
    const contentRow  = (data.y - box.atop - 1) + scroll;
    const sessionId   = headerLineMap[contentRow];
    if (sessionId === undefined) return;

    if (foldedSessions.has(sessionId)) {
      foldedSessions.delete(sessionId);
    } else {
      foldedSessions.add(sessionId);
    }
    render(currentSessions);
  });

  // ── Render ─────────────────────────────────────────────────────────────────

  function render(sessions) {
    currentSessions = sessions;
    box.setLabel(buildLabel(sessions));
    box.setContent(buildContent(sessions));
    screen.render();
  }

  return { widget: box, render };
}

module.exports = { createTaskPanel };
