#!/usr/bin/env node

/**
 * Start the notifyrelay server with test credentials
 * Run with: node start-test-server.js
 */

const { spawn } = require('child_process');

console.log('🚀 Starting notifyrelay test server...\n');

// Set environment variables
const env = {
  ...process.env,
  PUBLISH_KEY: 'test-publish-key',
  SUBSCRIBE_KEY: 'test-subscribe-key',
  PORT: '3000'
};

// Start the server
const server = spawn('node', ['server.js'], {
  env,
  stdio: 'inherit'
});

server.on('error', (error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

server.on('exit', (code) => {
  console.log(`\nServer exited with code ${code}`);
  process.exit(code);
});

// Handle Ctrl+C gracefully
process.on('SIGINT', () => {
  console.log('\n\n👋 Shutting down test server...');
  server.kill('SIGINT');
});

process.on('SIGTERM', () => {
  server.kill('SIGTERM');
});

console.log('ℹ️  Server configuration:');
console.log('   Port: 3000');
console.log('   PUBLISH_KEY: test-publish-key');
console.log('   SUBSCRIBE_KEY: test-subscribe-key');
console.log('\nℹ️  To run tests in another terminal: node test.js');
console.log('ℹ️  Press Ctrl+C to stop the server\n');
