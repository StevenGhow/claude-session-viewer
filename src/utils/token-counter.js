'use strict';

/**
 * Aggregate token usage across all assistant messages in a session.
 * Returns { inputTokens, outputTokens, cacheCreation, cacheRead, total }
 */
function aggregateTokens(messages) {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreation = 0;
  let cacheRead = 0;

  for (const msg of messages) {
    if (msg.type !== 'assistant') continue;
    const usage = msg.message && msg.message.usage;
    if (!usage) continue;

    inputTokens += usage.input_tokens || 0;
    outputTokens += usage.output_tokens || 0;
    cacheCreation += usage.cache_creation_input_tokens || 0;
    cacheRead += usage.cache_read_input_tokens || 0;
  }

  // total = only billable unique tokens; cache items are sub-counts of input_tokens,
  // so adding them again would double-count and inflate the figure 5-10×.
  const total = inputTokens + outputTokens;
  return { inputTokens, outputTokens, cacheCreation, cacheRead, total };
}

/**
 * Format token count as human-readable string, e.g. 12345 → "12.3k"
 */
function formatTokens(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return String(n);
}

module.exports = { aggregateTokens, formatTokens };
