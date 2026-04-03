'use strict';

const fs = require('fs');
const path = require('path');
const { getProjectsDir } = require('../utils/path-utils');
const { parseJsonlFile, extractSlug, extractCwd, extractLastPrompt, buildMessageList } = require('./jsonl-parser');
const { aggregateTokens } = require('../utils/token-counter');
const { detectState } = require('./state-detector');
const { extractTaskData } = require('./task-extractor');

/**
 * Scan ~/.claude/projects/ and return all sessions.
 * Each session: { sessionId, projectFolder, projectName, filePath, slug, cwd,
 *                 lastPrompt, state, stateDetail, tokens, mtimeMs, messages }
 */
function loadAllSessions() {
  const projectsDir = getProjectsDir();
  const sessions = [];

  let projectFolders;
  try {
    projectFolders = fs.readdirSync(projectsDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name);
  } catch {
    return sessions;
  }

  for (const folder of projectFolders) {
    const folderPath = path.join(projectsDir, folder);
    let files;
    try {
      files = fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'));
    } catch {
      continue;
    }

    for (const file of files) {
      const filePath = path.join(folderPath, file);
      const sessionId = path.basename(file, '.jsonl');

      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }

      const mtimeMs = stat.mtime.getTime();
      const events = parseJsonlFile(filePath);

      if (events.length === 0) continue;

      const slug = extractSlug(events);
      const cwd = extractCwd(events);
      const lastPrompt = extractLastPrompt(events);
      const messages = buildMessageList(events);
      const tokens = aggregateTokens(events);
      const { state, detail: stateDetail } = detectState(events, mtimeMs);
      const tasks = extractTaskData(events);
      // Use cwd basename as project name — more reliable than decoding the folder name,
      // since the folder encoding (-) is ambiguous with hyphens in directory names.
      const projectName = cwd ? path.basename(cwd) : folder;

      sessions.push({
        sessionId,
        projectFolder: folder,
        projectName,
        filePath,
        slug,
        cwd,
        lastPrompt,
        state,
        stateDetail,
        tokens,
        mtimeMs,
        messages,
        tasks,
      });
    }
  }

  // Filter out IDLE sessions — only show sessions with recent activity
  const active = sessions.filter(s => s.state !== 'IDLE');

  // Sort: streaming/executing/approval/asking first, then waiting, then by mtime desc
  const statePriority = { STREAMING: 0, EXECUTING: 1, NEEDS_APPROVAL: 2, ASKING: 3, WAITING: 4 };
  active.sort((a, b) => {
    const pa = statePriority[a.state] ?? 4;
    const pb = statePriority[b.state] ?? 4;
    if (pa !== pb) return pa - pb;
    return b.mtimeMs - a.mtimeMs;
  });

  return active;
}

/**
 * Reload a single session by file path. Returns updated session object or null.
 */
function reloadSession(filePath, projectFolder) {
  const sessionId = path.basename(filePath, '.jsonl');

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }

  const mtimeMs = stat.mtime.getTime();
  const events = parseJsonlFile(filePath);
  if (events.length === 0) return null;

  const slug = extractSlug(events);
  const cwd = extractCwd(events);
  const lastPrompt = extractLastPrompt(events);
  const messages = buildMessageList(events);
  const tokens = aggregateTokens(events);
  const { state, detail: stateDetail } = detectState(events, mtimeMs);
  const tasks = extractTaskData(events);
  const projectName = cwd ? path.basename(cwd) : projectFolder;

  return {
    sessionId, projectFolder, projectName, filePath,
    slug, cwd, lastPrompt, state, stateDetail, tokens, mtimeMs, messages, tasks,
  };
}

module.exports = { loadAllSessions, reloadSession };
