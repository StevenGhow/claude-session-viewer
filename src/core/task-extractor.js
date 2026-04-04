'use strict';

/**
 * Extract TodoWrite task lists and Agent invocations from raw JSONL events.
 *
 * Two distinct data sources:
 *   - TodoWrite:  each call is a FULL snapshot of the todo list; only the last call matters.
 *   - Agent:      each tool_use is a separate sub-agent; accumulated over the session.
 *                 A matching tool_result means it completed.
 */

const STATUS_ICON = {
  completed:   '✓',
  in_progress: '→',
  pending:     '☐',
};

/**
 * @param {Array} events - raw events from parseJsonlFile
 * @returns {{ todos: Array, agents: Array }}
 */
function extractTaskData(events) {
  return {
    todos:  extractLatestTodos(events),
    agents: extractAgentCalls(events),
  };
}

/**
 * Find the most recent TodoWrite tool_use and return its todos array.
 * Scans backwards — first match wins.
 */
function extractLatestTodos(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const evt = events[i];
    if (evt.type !== 'assistant') continue;
    const content = evt.message && evt.message.content;
    if (!Array.isArray(content)) continue;

    for (let j = content.length - 1; j >= 0; j--) {
      const item = content[j];
      if (item.type === 'tool_use' && item.name === 'TodoWrite') {
        const todos = item.input && item.input.todos;
        if (Array.isArray(todos) && todos.length > 0) return todos;
      }
    }
  }
  return [];
}

/**
 * Collect all Agent tool_use calls in chronological order.
 * Mark each as completed if a tool_result with the matching id exists.
 */
function extractAgentCalls(events) {
  // First pass: collect all received tool_result IDs
  const resultsReceived = new Set();
  for (const evt of events) {
    if (evt.type !== 'user') continue;
    const content = evt.message && evt.message.content;
    if (!Array.isArray(content)) continue;
    for (const item of content) {
      if (item.type === 'tool_result') resultsReceived.add(item.tool_use_id);
    }
  }

  // Second pass: find Agent tool calls
  const agents = [];
  for (const evt of events) {
    if (evt.type !== 'assistant') continue;
    const content = evt.message && evt.message.content;
    if (!Array.isArray(content)) continue;

    for (const item of content) {
      if (item.type !== 'tool_use' || item.name !== 'Agent') continue;
      const prompt = (item.input && item.input.prompt != null ? String(item.input.prompt) : '') || '(no description)';
      const subagentType = (item.input && item.input.subagent_type != null ? String(item.input.subagent_type) : '') || 'agent';

      agents.push({
        id:           item.id,
        subagentType: subagentType.replace(/^everything-claude-code:/, ''), // strip namespace prefix
        description:  prompt.split('\n')[0].slice(0, 60),
        timestamp:    evt.timestamp,
        completed:    resultsReceived.has(item.id),
      });
    }
  }

  return agents;
}

module.exports = { extractTaskData, STATUS_ICON };
