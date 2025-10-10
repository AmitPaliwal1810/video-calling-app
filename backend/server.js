require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const cors = require('cors');
const connectDB = require('./config/db');

const app = express();
const server = http.createServer(app);
const io = socketIO(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// Connect to MongoDB
connectDB();

// Middleware
app.use(cors({
  origin: '*',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

// API request logger
app.use((req, res, next) => {
  console.log(`📡 ${req.method} ${req.originalUrl} - ${new Date().toLocaleTimeString()}`);
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/meetings', require('./routes/meetings'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

// WebRTC Signaling with Socket.io
const rooms = new Map(); // Store room information
const userSockets = new Map(); // Track user to socket mapping

io.on('connection', (socket) => {
  console.log('🔌 New client connected:', socket.id);

  // Join a meeting room
  socket.on('join-room', ({ roomId, userId, userName }) => {
    console.log(`🚪 User ${userName} (${userId}) attempting to join room ${roomId}`);
    
    socket.join(roomId);

    // Initialize room if it doesn't exist
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Map());
    }

    const room = rooms.get(roomId);

    // CRITICAL: Check if this user already has ANY connection in ANY room
    const existingSocketId = userSockets.get(userId);
    
    if (existingSocketId && existingSocketId !== socket.id) {
      console.log(`⚠️  User ${userName} (${userId}) already has active connection: ${existingSocketId}`);
      
      // Force disconnect the old socket
      const oldSocket = io.sockets.sockets.get(existingSocketId);
      if (oldSocket) {
        console.log(`🔌 Force disconnecting old socket: ${existingSocketId}`);
        
        // Notify all rooms the old socket was in
        oldSocket.rooms.forEach(roomName => {
          if (roomName !== oldSocket.id) { // Skip the socket's own room
            oldSocket.to(roomName).emit('user-left', {
              userId,
              socketId: existingSocketId,
              reason: 'duplicate_connection'
            });
          }
        });
        
        // Remove from all rooms
        oldSocket.leaveAll();
        oldSocket.disconnect(true);
      }
      
      // Clean up old socket from userSockets map
      userSockets.delete(userId);
    }

    // Add new socket to userSockets map
    userSockets.set(userId, socket.id);
    
    // Add to room
    room.set(socket.id, { userId, userName, socketId: socket.id });

    // Get all users in the room except the one joining
    const usersInRoom = Array.from(room.values()).filter(user => user.socketId !== socket.id);

    // Notify the joining user about existing users
    socket.emit('existing-users', usersInRoom);

    // Notify other users about the new user
    socket.to(roomId).emit('user-joined', {
      userId,
      userName,
      socketId: socket.id
    });

    console.log(`✅ User ${userName} joined room ${roomId} (${room.size} total users)`);
    console.log(`📊 Total active users across all rooms: ${userSockets.size}`);
  });

  // WebRTC signaling - offer
  socket.on('offer', ({ offer, to, from, userName, userId }) => {
    console.log(`📤 Relaying offer from ${userName || socket.id} to socket ${to}`);
    socket.to(to).emit('offer', {
      offer,
      from,
      userName: userName || 'User',
      userId
    });
  });

  // WebRTC signaling - answer
  socket.on('answer', ({ answer, to, from }) => {
    console.log(`📥 Relaying answer from socket ${from} to socket ${to}`);
    socket.to(to).emit('answer', {
      answer,
      from
    });
  });

  // WebRTC signaling - ICE candidate
  socket.on('ice-candidate', ({ candidate, to, from }) => {
    console.log(`🧊 Relaying ICE candidate from socket ${from} to socket ${to}`);
    socket.to(to).emit('ice-candidate', {
      candidate,
      from
    });
  });

  // WebRTC signaling - Screen share
  socket.on('screen-share-signaling', ({ signal, to, from, userName }) => {
    console.log(`🖥️ Relaying screen share signaling from ${userName} (${from}) to ${to}`);
    socket.to(to).emit('screen-share-signaling', {
      signal,
      from,
      userName
    });
  });

  // WebRTC signaling - Screen share receiver
  socket.on('screen-share-receiver-signaling', ({ signal, to, from, userName, screenShareId }) => {
    console.log(`🖥️ Relaying screen share receiver signaling from ${userName} (${from}) to ${to} for screen share ${screenShareId}`);
    socket.to(to).emit('screen-share-receiver-signaling', {
      signal,
      from,
      userName,
      screenShareId
    });
  });

  // Toggle video
  socket.on('toggle-video', ({ roomId, userId, enabled }) => {
    socket.to(roomId).emit('user-toggled-video', { userId, socketId: socket.id, enabled });
  });

  // Toggle audio
  socket.on('toggle-audio', ({ roomId, userId, enabled }) => {
    socket.to(roomId).emit('user-toggled-audio', { userId, socketId: socket.id, enabled });
  });

  // Screen sharing events
  socket.on('screen-share-started', ({ roomId, userId, userName }) => {
    console.log(`🖥️ User ${userName} (${userId}) started screen sharing in room ${roomId}`);
    
    // Generate a unique screen share ID
    const screenShareId = `screen-${userId}-${Date.now()}`;
    
    socket.to(roomId).emit('user-started-screen-share', { 
      userId, 
      userName, 
      socketId: socket.id,
      screenShareId: screenShareId
    });
  });

  socket.on('screen-share-stopped', ({ roomId, userId, userName }) => {
    console.log(`🖥️ User ${userName} (${userId}) stopped screen sharing in room ${roomId}`);
    socket.to(roomId).emit('user-stopped-screen-share', { 
      userId, 
      userName, 
      socketId: socket.id 
    });
  });

  // Leave room
  socket.on('leave-room', ({ roomId, userId }) => {
    console.log(`👋 User ${userId} is leaving room ${roomId}`);

    // Notify ALL other users in the room BEFORE removing
    socket.to(roomId).emit('user-left', {
      userId,
      socketId: socket.id,
      reason: 'user_left'
    });

    handleUserLeave(socket, roomId, userId);
  });

  // Disconnect
  socket.on('disconnect', (reason) => {
    console.log('🔴 Client disconnected:', socket.id, '- Reason:', reason);

    // Find which user this socket belongs to
    let disconnectedUserId = null;
    userSockets.forEach((socketId, userId) => {
      if (socketId === socket.id) {
        disconnectedUserId = userId;
      }
    });

    // Remove user from all rooms
    rooms.forEach((room, roomId) => {
      if (room.has(socket.id)) {
        const user = room.get(socket.id);
        console.log(`🚪 Removing ${user.userName} from room ${roomId} due to disconnect`);

        // Notify ALL other users in the room BEFORE removing
        socket.to(roomId).emit('user-left', {
          userId: user.userId,
          socketId: socket.id,
          reason: 'disconnected'
        });

        handleUserLeave(socket, roomId, user.userId);
      }
    });

    // Clean up userSockets mapping
    if (disconnectedUserId) {
      userSockets.delete(disconnectedUserId);
      console.log(`🗑️  Removed user ${disconnectedUserId} from userSockets map`);
    }
  });
});

// Helper function to handle user leaving
function handleUserLeave(socket, roomId, userId) {
  const room = rooms.get(roomId);
  if (room) {
    room.delete(socket.id);

    // If room is empty, delete it
    if (room.size === 0) {
      rooms.delete(roomId);
      console.log(`🗑️  Room ${roomId} is now empty and deleted`);
    } else {
      console.log(`📊 Room ${roomId} now has ${room.size} user(s)`);
    }

    socket.leave(roomId);
    console.log(`✅ User ${userId} left room ${roomId}`);
  }
}

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
