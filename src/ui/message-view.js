'use strict';

const blessed = require('blessed');
const dayjs = require('dayjs');
const { getStateDisplay } = require('../core/state-detector');
const { formatTokens } = require('../utils/token-counter');

const MAX_TEXT_LINE_LEN = 120;
const MAX_TOOL_INPUT_LINES = 8;
const MAX_TOOL_RESULT_LINES = 10;

function truncate(text, maxLines) {
  const lines = text.split('\n');
  if (lines.length <= maxLines) return text;
  return lines.slice(0, maxLines).join('\n') + `\n{grey-fg}  ... (${lines.length - maxLines} more lines){/grey-fg}`;
}

function escapeMarkup(str) {
  return String(str).replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}

function wrapLine(str) {
  if (str.length <= MAX_TEXT_LINE_LEN) return str;
  const chunks = [];
  for (let i = 0; i < str.length; i += MAX_TEXT_LINE_LEN) {
    chunks.push(str.slice(i, i + MAX_TEXT_LINE_LEN));
  }
  return chunks.join('\n  ');
}

/**
 * Render a message object into blessed markup lines.
 */
function renderMessage(msg) {
  const lines = [];
  const time = msg.timestamp ? dayjs(msg.timestamp).format('HH:mm:ss') : '';
  const timeTag = `{grey-fg}${time}{/grey-fg}`;

  switch (msg.kind) {
    case 'user': {
      const text = escapeMarkup(msg.text);
      lines.push(`{cyan-fg}┌ 👤 User{/cyan-fg}  ${timeTag}`);
      for (const line of text.split('\n').slice(0, 30)) {
        lines.push(`{cyan-fg}│{/cyan-fg} ${wrapLine(line)}`);
      }
      if (msg.text.split('\n').length > 30) {
        lines.push(`{cyan-fg}│{/cyan-fg} {grey-fg}... (truncated){/grey-fg}`);
      }
      lines.push(`{cyan-fg}└─{/cyan-fg}`);
      break;
    }

    case 'assistant': {
      const text = escapeMarkup(msg.text);
      lines.push(`{green-fg}┌ 💬 Claude{/green-fg}  ${timeTag}`);
      for (const line of text.split('\n')) {
        lines.push(`{green-fg}│{/green-fg} ${wrapLine(line)}`);
      }
      if (msg.tokens) {
        const t = msg.tokens;
        const tokenLine = `in:${formatTokens(t.input_tokens || 0)} out:${formatTokens(t.output_tokens || 0)} cache-r:${formatTokens(t.cache_read_input_tokens || 0)} cache-c:${formatTokens(t.cache_creation_input_tokens || 0)}`;
        lines.push(`{green-fg}│{/green-fg} {grey-fg}[tokens: ${tokenLine}]{/grey-fg}`);
      }
      lines.push(`{green-fg}└─{/green-fg}`);
      break;
    }

    case 'thinking': {
      lines.push(`{grey-fg}┄ ◉ [thinking...] ${time}{/grey-fg}`);
      break;
    }

    case 'tool_use': {
      const inputStr = JSON.stringify(msg.toolInput, null, 2);
      const inputTruncated = truncate(escapeMarkup(inputStr), MAX_TOOL_INPUT_LINES);
      lines.push(`{yellow-fg}┌ 🔧 Tool: ${escapeMarkup(msg.toolName)}{/yellow-fg}  ${timeTag}`);
      for (const line of inputTruncated.split('\n')) {
        lines.push(`{yellow-fg}│{/yellow-fg} {grey-fg}${line}{/grey-fg}`);
      }
      lines.push(`{yellow-fg}└─{/yellow-fg}`);
      break;
    }

    case 'tool_result': {
      const isErr = msg.isError;
      const color = isErr ? 'red' : 'white';
      const icon = isErr ? '✗' : '✓';
      const text = truncate(escapeMarkup(msg.text || '(empty)'), MAX_TOOL_RESULT_LINES);
      lines.push(`{${color}-fg}  ${icon} Result [${escapeMarkup(msg.toolName)}]{/${color}-fg}  ${timeTag}`);
      for (const line of text.split('\n')) {
        lines.push(`  {grey-fg}${line}{/grey-fg}`);
      }
      break;
    }

    case 'system': {
      lines.push(`{grey-fg}  ⚙ ${escapeMarkup(msg.text)}  ${time}{/grey-fg}`);
      break;
    }
  }

  return lines;
}

/**
 * Create the right-panel message view widget.
 */
function createMessageView(screen, options) {
  const box = blessed.box({
    ...options,
    scrollable: true,
    alwaysScroll: true,
    tags: true,
    keys: true,
    vi: true,
    mouse: true,
    scrollbar: {
      ch: '│',
      style: { fg: 'grey' },
    },
    border: { type: 'line', fg: 'grey' },
    label: ' Messages ',
    padding: { left: 1, right: 1 },
  });

  let userScrolled = false;

  box.on('scroll', () => {
    // If user scrolled up from bottom, lock auto-scroll off
    const atBottom = box.getScrollPerc() >= 99;
    userScrolled = !atBottom;
  });

  /**
   * Render a session's messages and header into the box.
   */
  function render(session) {
    if (!session) {
      box.setLabel(' Messages ');
      box.setContent('{grey-fg}  Select a session from the left panel.{/grey-fg}');
      screen.render();
      return;
    }

    const display = getStateDisplay(session.state);
    const stateLabel = `{${display.color}-fg}${display.badge} ${display.label}{/${display.color}-fg}`;
    const name = session.slug || session.projectName || session.sessionId.slice(0, 8);
    box.setLabel(` ${name} `);

    const lines = [];

    // Header
    lines.push(`{bold}${escapeMarkup(name)}{/bold}  ${stateLabel}`);
    lines.push(`{grey-fg}${escapeMarkup(session.projectName || '')}  ·  ${dayjs(session.mtimeMs).format('YYYY-MM-DD HH:mm:ss')}{/grey-fg}`);
    if (session.cwd) {
      lines.push(`{grey-fg}cwd: ${escapeMarkup(session.cwd)}{/grey-fg}`);
    }
    if (session.stateDetail) {
      lines.push(`{yellow-fg}⚠ ${escapeMarkup(session.stateDetail)}{/yellow-fg}`);
    }
    lines.push('');

    // Messages
    if (session.messages.length === 0) {
      lines.push('{grey-fg}  (no messages yet){/grey-fg}');
    } else {
      for (const msg of session.messages) {
        const rendered = renderMessage(msg);
        lines.push(...rendered);
        lines.push('');
      }
    }

    // Token summary footer
    const t = session.tokens;
    lines.push('{grey-fg}─── Token Summary ───────────────────────────────────{/grey-fg}');
    lines.push(`{grey-fg}in: ${formatTokens(t.inputTokens)}  out: ${formatTokens(t.outputTokens)}  cache-read: ${formatTokens(t.cacheRead)}  cache-create: ${formatTokens(t.cacheCreation)}{/grey-fg}`);

    box.setContent(lines.join('\n'));

    // Auto-scroll to bottom unless user has scrolled up
    if (!userScrolled) {
      box.setScrollPerc(100);
    }

    screen.render();
  }

  function resetScroll() {
    userScrolled = false;
    box.setScrollPerc(100);
  }

  return { widget: box, render, resetScroll };
}

module.exports = { createMessageView };
