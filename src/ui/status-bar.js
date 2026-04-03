'use strict';

const blessed = require('blessed');

function createStatusBar(screen, options) {
  const bar = blessed.box({
    ...options,
    tags: true,
    style: { fg: 'grey', bg: 'black' },
  });

  function setDefault() {
    bar.setContent(
      ' {yellow-fg}↑↓/jk{/yellow-fg} select  ' +
      '{yellow-fg}Enter{/yellow-fg} msgs  ' +
      '{yellow-fg}a{/yellow-fg} tasks  ' +
      '{yellow-fg}i{/yellow-fg} reply  ' +
      '{yellow-fg}t{/yellow-fg} tmux  ' +
      '{yellow-fg}r{/yellow-fg} reload  ' +
      '{yellow-fg}g/G{/yellow-fg} scroll  ' +
      '{yellow-fg}q{/yellow-fg} quit'
    );
    screen.render();
  }

  function setMessage(msg, durationMs) {
    bar.setContent(' ' + msg);
    screen.render();
    if (durationMs) {
      setTimeout(setDefault, durationMs);
    }
  }

  setDefault();
  return { widget: bar, setDefault, setMessage };
}

module.exports = { createStatusBar };
