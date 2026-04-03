#!/usr/bin/env node
'use strict';

const { run } = require('../src/app');

try {
  run();
} catch (err) {
  console.error('Fatal error:', err.message);
  process.exit(1);
}
