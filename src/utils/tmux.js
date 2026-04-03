'use strict';

const { execSync, exec } = require('child_process');

/**
 * Check if tmux is running and return list of sessions.
 * Returns array of { name, windows, attached } or empty array if tmux not available.
 */
function listTmuxSessions() {
  try {
    const output = execSync('tmux list-sessions -F "#{session_name}|#{session_windows}|#{session_attached}"', {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).toString().trim();

    if (!output) return [];

    return output.split('\n').map(line => {
      const [name, windows, attached] = line.split('|');
      return { name, windows: parseInt(windows, 10), attached: attached === '1' };
    });
  } catch {
    return [];
  }
}

/**
 * Find the best matching tmux session for a given project cwd.
 * Matches by checking tmux window pane current paths.
 */
function findTmuxSessionForCwd(cwd) {
  try {
    // List all panes with their current paths and session names
    const output = execSync(
      'tmux list-panes -a -F "#{session_name}|#{pane_current_path}"',
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }
    ).toString().trim();

    if (!output) return null;

    for (const line of output.split('\n')) {
      const [sessionName, panePath] = line.split('|');
      if (panePath && cwd && panePath.startsWith(cwd)) {
        return sessionName;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Switch to a tmux session by name (non-blocking).
 */
function switchToTmuxSession(sessionName) {
  exec(`tmux switch-client -t "${sessionName}"`, { timeout: 2000 }, () => {});
}

/**
 * Send text + Enter to a tmux session/pane, simulating user keyboard input.
 * Returns true on success, false if tmux is unavailable or the command fails.
 */
function sendKeysToSession(sessionName, text) {
  try {
    // Wrap text in single-quotes; escape any single-quotes inside the text
    const escaped = text.replace(/'/g, "'\\''");
    execSync(`tmux send-keys -t '${sessionName}' '${escaped}' Enter`, {
      stdio:   'ignore',
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

module.exports = { listTmuxSessions, findTmuxSessionForCwd, switchToTmuxSession, sendKeysToSession };
