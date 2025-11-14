const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLISH_KEY = process.env.PUBLISH_KEY;
const SUBSCRIBE_KEY = process.env.SUBSCRIBE_KEY;

// Middleware
app.use(cors());
app.use(express.json());

// In-memory data structures
const messages = []; // Array of message objects
const subscribers = new Map(); // Map<subscriber_id, subscriber_info>
const activePolls = new Map(); // Map<subscriber_id, {resolve, timer}>

// Constants
const MESSAGE_EXPIRY_MS = 10000; // 10 seconds
const BATCH_BUFFER_MS = 200; // 200ms buffer after first message to batch additional messages
const LONG_POLL_TIMEOUT_MS = 55000; // 55 seconds max long poll duration
const SUBSCRIBER_ACTIVE_THRESHOLD_MS = 30000; // 30 seconds

// Helper: Generate unique ID
function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2);
}

// Helper: Clean up expired messages
function cleanupExpiredMessages() {
  const now = Date.now();
  const initialCount = messages.length;
  
  // Remove messages older than MESSAGE_EXPIRY_MS
  let i = 0;
  while (i < messages.length) {
    if (now - messages[i].timestamp > MESSAGE_EXPIRY_MS) {
      messages.splice(i, 1);
    } else {
      i++;
    }
  }
  
  const removed = initialCount - messages.length;
  if (removed > 0) {
    console.log(`[Cleanup] Removed ${removed} expired messages. Remaining: ${messages.length}`);
  }
}

// Helper: Clean up inactive subscribers
function cleanupInactiveSubscribers() {
  const now = Date.now();
  const initialCount = subscribers.size;
  
  for (const [subscriberId, info] of subscribers.entries()) {
    if (now - info.lastSeen.getTime() > 300000) { // 5 minutes
      subscribers.delete(subscriberId);
      console.log(`[Cleanup] Removed inactive subscriber: ${subscriberId}`);
    }
  }
  
  const removed = initialCount - subscribers.size;
  if (removed > 0) {
    console.log(`[Cleanup] Removed ${removed} inactive subscribers. Remaining: ${subscribers.size}`);
  }
}

// Background cleanup tasks
setInterval(cleanupExpiredMessages, 5000); // Every 5 seconds
setInterval(cleanupInactiveSubscribers, 60000); // Every 60 seconds

// Authentication middleware for publishers
function authenticatePublisher(req, res, next) {
  const authHeader = req.headers.authorization;
  
  if (!PUBLISH_KEY) {
    return res.status(500).json({ error: 'Server configuration error: PUBLISH_KEY not set' });
  }
  
  if (!authHeader || authHeader !== PUBLISH_KEY) {
    console.log(`[Auth] Publish authentication failed`);
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
}

// Authentication middleware for subscribers
function authenticateSubscriber(req, res, next) {
  const authHeader = req.headers.authorization;
  
  if (!SUBSCRIBE_KEY) {
    return res.status(500).json({ error: 'Server configuration error: SUBSCRIBE_KEY not set' });
  }
  
  if (!authHeader || authHeader !== SUBSCRIBE_KEY) {
    console.log(`[Auth] Subscribe authentication failed`);
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
}

// POST /publish - Publish a message to a topic
app.post('/publish', authenticatePublisher, (req, res) => {
  const { topic, message } = req.body;
  
  if (!topic || !message) {
    return res.status(400).json({ error: 'Both topic and message are required' });
  }
  
  // Create new message
  const newMessage = {
    id: generateId(),
    topic,
    message,
    timestamp: Date.now(),
    deliveredTo: new Set()
  };
  
  messages.push(newMessage);
  
  console.log(`[Publish] Topic: ${topic}, Message ID: ${newMessage.id}, Total messages: ${messages.length}`);
  
  res.json({ success: true, messageId: newMessage.id });
});

// Helper function to check for messages for a subscriber
function getMessagesForSubscriber(subscriber_id, topics) {
  const now = Date.now();
  const relevantMessages = [];
  
  for (const msg of messages) {
    // Check if message is not expired
    if (now - msg.timestamp <= MESSAGE_EXPIRY_MS) {
      // Check if message matches any of the subscriber's topics
      if (topics.includes(msg.topic)) {
        // Check if not already delivered to this subscriber
        if (!msg.deliveredTo.has(subscriber_id)) {
          relevantMessages.push(msg);
        }
      }
    }
  }
  
  return relevantMessages;
}

// POST /poll - Long polling for subscribers
app.post('/poll', authenticateSubscriber, async (req, res) => {
  const { subscriber_id, subscriber_name, topics, timeout } = req.body;
  
  if (!subscriber_id || !subscriber_name || !Array.isArray(topics)) {
    return res.status(400).json({ error: 'subscriber_id, subscriber_name, and topics array are required' });
  }
  
  // Optional timeout parameter (in milliseconds), defaults to LONG_POLL_TIMEOUT_MS
  const pollTimeout = (timeout !== undefined && typeof timeout === 'number' && timeout >= 0) 
    ? Math.min(timeout, LONG_POLL_TIMEOUT_MS) 
    : LONG_POLL_TIMEOUT_MS;
  
  // Cancel any existing active poll for this subscriber
  if (activePolls.has(subscriber_id)) {
    const existingPoll = activePolls.get(subscriber_id);
    clearTimeout(existingPoll.timer);
    existingPoll.resolve({ cancelled: true });
    activePolls.delete(subscriber_id);
    console.log(`[Poll] Cancelled previous poll for subscriber: ${subscriber_id}`);
  }
  
  // Update or create subscriber info
  subscribers.set(subscriber_id, {
    subscriber_id,
    subscriber_name,
    topics,
    lastSeen: new Date()
  });
  
  console.log(`[Poll] Subscriber ${subscriber_id} (${subscriber_name}) long polling for topics: ${topics.join(', ')} (timeout: ${pollTimeout}ms)`);
  
  let responded = false;
  let checkInterval;
  let timeoutTimer;
  
  // Function to respond with messages
  const respondWithMessages = () => {
    if (responded) return;
    responded = true;
    
    if (checkInterval) clearInterval(checkInterval);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    activePolls.delete(subscriber_id);
    
    // Collect and mark messages as delivered
    const relevantMessages = getMessagesForSubscriber(subscriber_id, topics);
    for (const msg of relevantMessages) {
      msg.deliveredTo.add(subscriber_id);
    }
    
    console.log(`[Poll] Delivering ${relevantMessages.length} messages to subscriber: ${subscriber_id}`);
    
    // Group messages by topic and format response
    const messagesByTopic = {};
    for (const msg of relevantMessages) {
      if (!messagesByTopic[msg.topic]) {
        messagesByTopic[msg.topic] = [];
      }
      messagesByTopic[msg.topic].push({
        message: msg.message,
        timestamp: new Date(msg.timestamp).toISOString()
      });
    }
    
    res.json({
      messages: messagesByTopic,
      count: relevantMessages.length
    });
  };
  
  // Check for messages every 100ms
  checkInterval = setInterval(() => {
    const availableMessages = getMessagesForSubscriber(subscriber_id, topics);
    
    if (availableMessages.length > 0) {
      // Messages found! Wait for batch buffer then respond
      clearInterval(checkInterval);
      console.log(`[Poll] Message arrived for ${subscriber_id}, waiting ${BATCH_BUFFER_MS}ms for batching...`);
      
      setTimeout(respondWithMessages, BATCH_BUFFER_MS);
    }
  }, 100);
  
  // Maximum long poll timeout
  timeoutTimer = setTimeout(() => {
    console.log(`[Poll] Long poll timeout for ${subscriber_id}`);
    respondWithMessages();
  }, pollTimeout);
  
  // Track this active poll
  activePolls.set(subscriber_id, {
    resolve: respondWithMessages,
    timer: timeoutTimer,
    interval: checkInterval
  });
});

// GET /subscribers - Public endpoint to list active subscribers
app.get('/subscribers', (req, res) => {
  const now = Date.now();
  const activeSubscribers = [];
  
  for (const [subscriberId, info] of subscribers.entries()) {
    const lastSeenTime = info.lastSeen.getTime();
    
    // Only include subscribers active in the last 30 seconds
    if (now - lastSeenTime <= SUBSCRIBER_ACTIVE_THRESHOLD_MS) {
      activeSubscribers.push({
        subscriber_id: info.subscriber_id,
        subscriber_name: info.subscriber_name,
        last_seen: info.lastSeen.toISOString()
      });
    }
  }
  
  console.log(`[Subscribers] Returning ${activeSubscribers.length} active subscribers`);
  
  res.json({ subscribers: activeSubscribers });
});

// Health check endpoint
app.get('/', (req, res) => {
  res.json({
    service: 'notifyrelay',
    status: 'running',
    uptime: process.uptime(),
    stats: {
      messages: messages.length,
      subscribers: subscribers.size,
      activePolls: activePolls.size
    }
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`[Server] notifyrelay listening on port ${PORT}`);
  console.log(`[Server] PUBLISH_KEY configured: ${!!PUBLISH_KEY}`);
  console.log(`[Server] SUBSCRIBE_KEY configured: ${!!SUBSCRIBE_KEY}`);
});
