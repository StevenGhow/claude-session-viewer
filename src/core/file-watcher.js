'use strict';

const chokidar = require('chokidar');
const path = require('path');
const { getProjectsDir } = require('../utils/path-utils');

/**
 * Watch ~/.claude/projects/**\/*.jsonl for changes.
 * Emits: 'changed' ({ filePath, projectFolder }) when a file is added or modified.
 * Returns the chokidar watcher instance (call .close() to stop).
 */
function watchSessions(onChange) {
  const projectsDir = getProjectsDir();
  const pattern = path.join(projectsDir, '**', '*.jsonl');

  const watcher = chokidar.watch(pattern, {
    persistent: true,
    ignoreInitial: true,       // don't fire for existing files at startup
    awaitWriteFinish: {
      stabilityThreshold: 500, // wait 500ms after last write before emitting (fix #8:
      pollInterval: 100,       // Claude streams in chunks; 100ms was too short)
    },
    depth: 2,                  // projects/folder/file.jsonl — depth 2 is enough
  });

  watcher.on('add', filePath => {
    const projectFolder = path.basename(path.dirname(filePath));
    onChange({ filePath, projectFolder });
  });

  watcher.on('change', filePath => {
    const projectFolder = path.basename(path.dirname(filePath));
    onChange({ filePath, projectFolder });
  });

  watcher.on('error', err => {
    // Silently ignore watcher errors — non-critical
    void err;
  });

  return watcher;
}

module.exports = { watchSessions };
