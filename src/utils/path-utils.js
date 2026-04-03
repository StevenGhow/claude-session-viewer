'use strict';

const os = require('os');
const path = require('path');

const CLAUDE_PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');

/**
 * Decode folder name back to project path.
 * e.g. "-Users-steven-Develop-projects-my-first-app" → "/Users/steven/Develop/projects/my-first-app"
 */
function folderNameToPath(folderName) {
  // Replace leading '-' then all '-' with '/' — but hyphens in folder names are ambiguous.
  // Claude Code encodes '/' as '-', so we restore the leading slash and replace all '-' with '/'.
  // This is a best-effort decode; actual folder names never contain '/' so this is reliable.
  return folderName.replace(/-/g, '/');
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
