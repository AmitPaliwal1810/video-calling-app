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

io.on('connection', (socket) => {
  console.log('🔌 New client connected:', socket.id);

  // Join a meeting room
  socket.on('join-room', ({ roomId, userId, userName }) => {
    socket.join(roomId);

    // Initialize room if it doesn't exist
    if (!rooms.has(roomId)) {
      rooms.set(roomId, new Map());
    }

    const room = rooms.get(roomId);

    // Check if this user already has a connection in the room (duplicate prevention)
    let existingSocketId = null;
    room.forEach((user, socketId) => {
      if (user.userId === userId && socketId !== socket.id) {
        existingSocketId = socketId;
      }
    });

    // Remove old connection if exists
    if (existingSocketId) {
      console.log(`⚠️  Removing duplicate connection for ${userName} (old: ${existingSocketId}, new: ${socket.id})`);
      room.delete(existingSocketId);
      socket.to(roomId).emit('user-left', {
        userId,
        socketId: existingSocketId
      });
    }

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
  });

  // WebRTC signaling - offer
  socket.on('offer', ({ offer, to, from }) => {
    socket.to(to).emit('offer', {
      offer,
      from
    });
  });

  // WebRTC signaling - answer
  socket.on('answer', ({ answer, to, from }) => {
    socket.to(to).emit('answer', {
      answer,
      from
    });
  });

  // WebRTC signaling - ICE candidate
  socket.on('ice-candidate', ({ candidate, to, from }) => {
    socket.to(to).emit('ice-candidate', {
      candidate,
      from
    });
  });

  // Screen sharing started
  socket.on('start-screen-share', ({ roomId, userId }) => {
    socket.to(roomId).emit('user-started-screen-share', { userId, socketId: socket.id });
  });

  // Screen sharing stopped
  socket.on('stop-screen-share', ({ roomId, userId }) => {
    socket.to(roomId).emit('user-stopped-screen-share', { userId, socketId: socket.id });
  });

  // Toggle video
  socket.on('toggle-video', ({ roomId, userId, enabled }) => {
    socket.to(roomId).emit('user-toggled-video', { userId, socketId: socket.id, enabled });
  });

  // Toggle audio
  socket.on('toggle-audio', ({ roomId, userId, enabled }) => {
    socket.to(roomId).emit('user-toggled-audio', { userId, socketId: socket.id, enabled });
  });

  // Leave room
  socket.on('leave-room', ({ roomId, userId }) => {
    console.log(`👋 User ${userId} is leaving room ${roomId}`);
    handleUserLeave(socket, roomId, userId);
  });

  // Disconnect
  socket.on('disconnect', (reason) => {
    console.log('🔴 Client disconnected:', socket.id, '- Reason:', reason);

    // Remove user from all rooms
    rooms.forEach((room, roomId) => {
      if (room.has(socket.id)) {
        const user = room.get(socket.id);
        console.log(`🚪 Removing ${user.userName} from room ${roomId} due to disconnect`);
        handleUserLeave(socket, roomId, user.userId);
      }
    });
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

    // Notify other users
    socket.to(roomId).emit('user-left', {
      userId,
      socketId: socket.id
    });

    socket.leave(roomId);
    console.log(`✅ User ${userId} left room ${roomId}`);
  }
}

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
