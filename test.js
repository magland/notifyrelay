#!/usr/bin/env node

/**
 * Simple test script for notifyrelay service
 * Run with: node test.js
 * Make sure the server is running first with test keys:
 * PUBLISH_KEY=test-publish-key SUBSCRIBE_KEY=test-subscribe-key npm start
 */

const BASE_URL = 'http://localhost:3000';
const PUBLISH_KEY = 'test-publish-key';
const SUBSCRIBE_KEY = 'test-subscribe-key';

let testsPassed = 0;
let testsFailed = 0;

function logSuccess(message) {
  console.log(`✅ ${message}`);
  testsPassed++;
}

function logError(message) {
  console.log(`❌ ${message}`);
  testsFailed++;
}

function logInfo(message) {
  console.log(`ℹ️  ${message}`);
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Test 1: Health check
async function testHealthCheck() {
  logInfo('Test 1: Health check');
  try {
    const response = await fetch(`${BASE_URL}/`);
    const data = await response.json();
    
    if (data.service === 'notifyrelay' && data.status === 'running') {
      logSuccess('Health check passed');
    } else {
      logError('Health check failed - unexpected response');
    }
  } catch (error) {
    logError(`Health check failed - ${error.message}`);
  }
}

// Test 2: Publish a message
async function testPublish() {
  logInfo('Test 2: Publishing a message');
  try {
    const response = await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'publish-test-topic',
        message: 'Test message 1'
      })
    });
    
    const data = await response.json();
    
    if (data.success && data.messageId) {
      logSuccess(`Message published with ID: ${data.messageId}`);
    } else {
      logError('Publish failed - no success response');
    }
  } catch (error) {
    logError(`Publish failed - ${error.message}`);
  }
}

// Test 3: Long poll and receive message
async function testLongPoll() {
  logInfo('Test 3: Testing long poll with message delivery');
  
  try {
    // Start a poll in the background
    const pollPromise = fetch(`${BASE_URL}/poll`, {
      method: 'POST',
      headers: {
        'Authorization': SUBSCRIBE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subscriber_id: 'test-sub-1',
        subscriber_name: 'test-client',
        topics: ['longpoll-test-topic']
      })
    });
    
    // Wait a bit then publish a message
    await sleep(300);
    
    await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'longpoll-test-topic',
        message: 'Long poll test message'
      })
    });
    
    // Wait for poll response
    const pollResponse = await pollPromise;
    const data = await pollResponse.json();
    
    if (data.count === 1 && data.messages['longpoll-test-topic']) {
      logSuccess(`Long poll received message: "${data.messages['longpoll-test-topic'][0].message}"`);
    } else {
      logError(`Long poll failed - expected 1 message, got ${data.count}`);
    }
  } catch (error) {
    logError(`Long poll test failed - ${error.message}`);
  }
}

// Test 4: Message batching
async function testBatching() {
  logInfo('Test 4: Testing message batching (200ms buffer)');
  
  try {
    // Start a poll
    const pollPromise = fetch(`${BASE_URL}/poll`, {
      method: 'POST',
      headers: {
        'Authorization': SUBSCRIBE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subscriber_id: 'test-sub-2',
        subscriber_name: 'batch-client',
        topics: ['batch-topic']
      })
    });
    
    // Wait a bit then publish multiple messages quickly
    await sleep(300);
    
    await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'batch-topic',
        message: 'Batch message 1'
      })
    });
    
    await sleep(50); // 50ms apart
    
    await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'batch-topic',
        message: 'Batch message 2'
      })
    });
    
    await sleep(50);
    
    await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'batch-topic',
        message: 'Batch message 3'
      })
    });
    
    // Wait for poll response
    const pollResponse = await pollPromise;
    const data = await pollResponse.json();
    
    if (data.count === 3) {
      logSuccess(`Batching works - received ${data.count} messages in one response`);
    } else {
      logError(`Batching test failed - expected 3 messages, got ${data.count}`);
    }
  } catch (error) {
    logError(`Batching test failed - ${error.message}`);
  }
}

// Test 5: Exactly-once delivery
async function testExactlyOnce() {
  logInfo('Test 5: Testing exactly-once delivery');
  
  try {
    // Publish a message
    await fetch(`${BASE_URL}/publish`, {
      method: 'POST',
      headers: {
        'Authorization': PUBLISH_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topic: 'once-topic',
        message: 'Deliver exactly once'
      })
    });
    
    await sleep(100);
    
    // Poll first time (short timeout for faster test)
    const response1 = await fetch(`${BASE_URL}/poll`, {
      method: 'POST',
      headers: {
        'Authorization': SUBSCRIBE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subscriber_id: 'test-sub-3',
        subscriber_name: 'once-client',
        topics: ['once-topic'],
        timeout: 500
      })
    });
    
    const data1 = await response1.json();
    
    // Poll second time (should not get the same message)
    const response2 = await fetch(`${BASE_URL}/poll`, {
      method: 'POST',
      headers: {
        'Authorization': SUBSCRIBE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subscriber_id: 'test-sub-3',
        subscriber_name: 'once-client',
        topics: ['once-topic'],
        timeout: 500
      })
    });
    
    const data2 = await response2.json();
    
    if (data1.count === 1 && data2.count === 0) {
      logSuccess('Exactly-once delivery verified - message delivered only once');
    } else {
      logError(`Exactly-once failed - first poll: ${data1.count}, second poll: ${data2.count}`);
    }
  } catch (error) {
    logError(`Exactly-once test failed - ${error.message}`);
  }
}

// Test 6: Active subscribers endpoint
async function testSubscribers() {
  logInfo('Test 6: Testing active subscribers endpoint');
  
  try {
    // Start a poll to register as active subscriber (short timeout for faster test)
    const pollPromise = fetch(`${BASE_URL}/poll`, {
      method: 'POST',
      headers: {
        'Authorization': SUBSCRIBE_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        subscriber_id: 'active-sub',
        subscriber_name: 'active-client',
        topics: ['test'],
        timeout: 2000
      })
    });
    
    // Wait a bit then check subscribers
    await sleep(200);
    
    const response = await fetch(`${BASE_URL}/subscribers`);
    const data = await response.json();
    
    const found = data.subscribers.find(s => s.subscriber_id === 'active-sub');
    
    if (found && found.subscriber_name === 'active-client') {
      logSuccess(`Active subscriber found: ${found.subscriber_name}`);
    } else {
      logError('Active subscriber not found in /subscribers endpoint');
    }
    
    // Let the poll finish
    await pollPromise;
  } catch (error) {
    logError(`Subscribers test failed - ${error.message}`);
  }
}

// Test 7: Long poll timeout (optional - takes 55 seconds)
async function testLongPollTimeout() {
  logInfo('Test 7: Testing long poll timeout (this takes ~55 seconds, skipping by default)');
  logInfo('   To test manually: poll without publishing any messages and measure time');
  // Skipping this test as it takes too long
}

// Run all tests
async function runTests() {
  console.log('\n🧪 Running notifyrelay tests...\n');
  
  await testHealthCheck();
  await sleep(100);
  
  await testPublish();
  await sleep(100);
  
  await testLongPoll();
  await sleep(100);
  
  await testBatching();
  await sleep(100);
  
  await testExactlyOnce();
  await sleep(100);
  
  await testSubscribers();
  await sleep(100);
  
  testLongPollTimeout();
  
  console.log('\n' + '='.repeat(50));
  console.log(`✅ Passed: ${testsPassed}`);
  console.log(`❌ Failed: ${testsFailed}`);
  console.log('='.repeat(50) + '\n');
  
  process.exit(testsFailed > 0 ? 1 : 0);
}

runTests().catch(error => {
  console.error('Test suite failed:', error);
  process.exit(1);
});
