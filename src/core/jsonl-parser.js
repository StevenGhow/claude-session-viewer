'use strict';

const fs = require('fs');

/**
 * Parse a .jsonl file and return an array of raw event objects.
 * Skips lines that fail to parse.
 */
function parseJsonlFile(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }

  const events = [];
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // skip malformed lines
    }
  }
  return events;
}

/**
 * Extract the human-readable slug from events (appears after first tool interaction).
 */
function extractSlug(events) {
  for (const evt of events) {
    if (evt.slug) return evt.slug;
  }
  return null;
}

/**
 * Extract last known cwd from events.
 */
function extractCwd(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].cwd) return events[i].cwd;
  }
  return null;
}

/**
 * Extract the last user-visible prompt text (not meta, not tool_result).
 */
function extractLastPrompt(events) {
  // Check for explicit last-prompt type first
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === 'last-prompt') return events[i].lastPrompt;
  }
  // Fall back to last non-meta user message with string content
  for (let i = events.length - 1; i >= 0; i--) {
    const evt = events[i];
    if (evt.type === 'user' && !evt.isMeta && evt.message) {
      const content = evt.message.content;
      if (typeof content === 'string' && content.trim()) return content.trim();
    }
  }
  return null;
}

/**
 * Build a display-ready message list from raw events.
 * Filters noise (meta, snapshots, permission-mode, attachments).
 * Returns array of { kind, timestamp, text, toolName, toolInput, toolResult, tokens }
 */
function buildMessageList(events) {
  const messages = [];

  // Pass 1: collect ALL tool_use id→name mappings before building the message list.
  // This ensures tool_result entries can always resolve their tool name, even when
  // the corresponding tool_use appears later in the stream (fix #4).
  const toolUseMap = {};
  for (const evt of events) {
    if (evt.type !== 'assistant') continue;
    const content = evt.message && evt.message.content;
    if (!Array.isArray(content)) continue;
    for (const item of content) {
      if (item.type === 'tool_use' && item.id) toolUseMap[item.id] = item.name;
    }
  }

  // Pass 2: build the display message list
  for (const evt of events) {
    // Skip internal/housekeeping events
    if (['permission-mode', 'file-history-snapshot'].includes(evt.type)) continue;
    if (evt.type === 'attachment') continue;
    if (evt.isMeta) continue;

    if (evt.type === 'system') {
      // Show local commands (e.g. /config runs) — skip stdout-only lines
      if (evt.subtype === 'local_command' && evt.content) {
        // Filter out the stdout echo lines (they're noise)
        const content = evt.content;
        if (!content.includes('<local-command-stdout>') && !content.includes('<local-command-caveat>')) {
          const cmdMatch = content.match(/<command-name>([^<]+)<\/command-name>/);
          messages.push({
            kind: 'system',
            timestamp: evt.timestamp,
            text: cmdMatch ? `/${cmdMatch[1]}` : content.replace(/<[^>]+>/g, '').trim(),
          });
        }
      }
      continue;
    }

    if (evt.type === 'user') {
      const content = evt.message && evt.message.content;
      if (!content) continue;

      if (typeof content === 'string') {
        // Skip system-injected caveat/command messages
        if (content.includes('<local-command-caveat>') || content.includes('<command-name>')) continue;
        if (content.includes('<local-command-stdout>')) continue;
        if (content.trim()) {
          messages.push({
            kind: 'user',
            timestamp: evt.timestamp,
            text: content.trim(),
          });
        }
      } else if (Array.isArray(content)) {
        // tool_result messages
        for (const item of content) {
          if (item.type === 'tool_result') {
            const toolName = toolUseMap[item.tool_use_id] || '?';
            let resultText = item.content || '';

            // Handle persisted-output: show only the preview
            if (typeof resultText === 'string' && resultText.includes('<persisted-output>')) {
              const previewMatch = resultText.match(/Preview \(first 2KB\):\n([\s\S]*?)(?:\n\.\.\.|\n<\/persisted-output>|$)/);
              resultText = previewMatch
                ? '[output truncated] ' + previewMatch[1].trim()
                : '[output truncated — too large to display]';
            }

            // Flatten array content
            if (Array.isArray(resultText)) {
              resultText = resultText.map(r => (typeof r === 'string' ? r : r.text || '')).join('\n');
            }

            messages.push({
              kind: 'tool_result',
              timestamp: evt.timestamp,
              toolName,
              toolUseId: item.tool_use_id,
              isError: item.is_error || false,
              text: String(resultText).trim(),
              toolUseResult: evt.toolUseResult || null,
            });
          }
        }
      }
      continue;
    }

    if (evt.type === 'assistant') {
      const msgContent = evt.message && evt.message.content;
      if (!Array.isArray(msgContent)) continue;

      for (const item of msgContent) {
        if (item.type === 'thinking') {
          // Content is always empty (encrypted) — show placeholder
          messages.push({
            kind: 'thinking',
            timestamp: evt.timestamp,
            text: '',
          });
        } else if (item.type === 'text') {
          if (item.text && item.text.trim()) {
            messages.push({
              kind: 'assistant',
              timestamp: evt.timestamp,
              text: item.text.trim(),
              tokens: evt.message.usage || null,
            });
          }
        } else if (item.type === 'tool_use') {
          messages.push({
            kind: 'tool_use',
            timestamp: evt.timestamp,
            toolName: item.name,
            toolUseId: item.id,
            toolInput: item.input || {},
          });
        }
      }
    }
  }

  return messages;
}

module.exports = { parseJsonlFile, extractSlug, extractCwd, extractLastPrompt, buildMessageList };
