'use strict';

const os = require('os');
const path = require('path');

const CLAUDE_PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');

/**
 * Decode folder name back to project path (best-effort).
 * Claude Code encodes every '/' in the project path as '-', so the leading '-' becomes '/'.
 * e.g. "-home-user-myproject" → "/home/user/myproject"
 *
 * ⚠  Ambiguity: hyphens that were part of actual directory names are indistinguishable
 *    from path separators after encoding.  This function is only a fallback; prefer
 *    using the `cwd` field extracted from JSONL events wherever it is available (fix #10).
 */
function folderNameToPath(folderName) {
  // The folder name always starts with '-' (encoding of the leading '/').
  // Strip that first '-', then replace all remaining '-' with '/'.
  const withoutLeading = folderName.startsWith('-') ? folderName.slice(1) : folderName;
  return '/' + withoutLeading.replace(/-/g, '/');
}

/**
 * Extract a display-friendly project name from a folder name.
 * Returns the last path segment, e.g. "my-first-app"
 */
function folderNameToDisplayName(folderName) {
  const parts = folderName.split('-').filter(Boolean);
  // Find the last meaningful segment (project name is typically the last directory)
  // We reconstruct by taking everything after common path prefixes
  const decoded = folderNameToPath(folderName);
  return path.basename(decoded);
}

function getProjectsDir() {
  return CLAUDE_PROJECTS_DIR;
}

module.exports = { folderNameToPath, folderNameToDisplayName, getProjectsDir };
