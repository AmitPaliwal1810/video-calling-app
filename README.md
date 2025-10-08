# Video Calling Application

A full-stack MERN video calling application similar to Zoom, built with Next.js, Node.js, Express, MongoDB, and WebRTC.

## Features

- **User Authentication**: Sign up and login with JWT-based authentication
- **Meeting Management**:
  - Create instant meetings (start immediately)
  - Schedule meetings for later
  - Share meeting links
- **Video Calling**:
  - Real-time video and audio communication
  - Support for multiple participants (scalable to n users, tested with 4)
  - WebRTC-based peer-to-peer connections
- **Screen Sharing**: Share your screen during meetings
- **Meeting Controls**:
  - Toggle audio (mute/unmute)
  - Toggle video (camera on/off)
  - Leave meeting

## Tech Stack

### Frontend
- **Next.js** - React framework for the frontend
- **React** - UI library
- **Socket.io-client** - Real-time communication
- **Simple-peer** - WebRTC implementation
- **Axios** - HTTP client

### Backend
- **Node.js** - Runtime environment
- **Express** - Web framework
- **MongoDB** - Database
- **Mongoose** - MongoDB ODM
- **Socket.io** - Real-time bidirectional communication
- **JWT** - Authentication
- **bcryptjs** - Password hashing

## Project Structure

```
.
├── backend/
│   ├── config/
│   │   └── db.js                 # MongoDB connection
│   ├── middleware/
│   │   └── auth.js               # JWT authentication middleware
│   ├── models/
│   │   ├── User.js               # User model
│   │   └── Meeting.js            # Meeting model
│   ├── routes/
│   │   ├── auth.js               # Authentication routes
│   │   └── meetings.js           # Meeting routes
│   ├── .env.example              # Environment variables example
│   ├── server.js                 # Main server file with Socket.io
│   └── package.json
│
└── frontend/
    ├── src/
    │   ├── context/
    │   │   └── AuthContext.js    # Authentication context
    │   ├── pages/
    │   │   ├── index.js          # Home page (redirects)
    │   │   ├── login.js          # Login page
    │   │   ├── signup.js         # Signup page
    │   │   ├── dashboard.js      # Dashboard with meeting management
    │   │   ├── meeting/
    │   │   │   └── [meetingId].js # Video call room
    │   │   └── _app.js           # App wrapper
    │   ├── styles/
    │   │   └── globals.css       # Global styles
    │   └── utils/
    │       └── api.js            # API client configuration
    ├── .env.local.example        # Environment variables example
    ├── next.config.js
    └── package.json
```

## Installation & Setup

### Prerequisites
- Node.js (v14 or higher)
- MongoDB Atlas account (or local MongoDB)
- Modern web browser with WebRTC support

### 1. Clone or Download the Project

Navigate to the project directory:
```bash
cd /Users/hapanadevelopers/Desktop/Learning
```

### 2. Backend Setup

```bash
# Navigate to backend directory
cd backend

# Install dependencies
npm install

# Create .env file
cp .env.example .env
```

Edit the `.env` file with your configuration:
```env
PORT=5000
MONGODB_URI=your_mongodb_atlas_connection_string
JWT_SECRET=your_super_secret_jwt_key_change_this
NODE_ENV=development
FRONTEND_URL=http://localhost:3000
```

**Getting MongoDB URI:**
1. Go to [MongoDB Atlas](https://www.mongodb.com/cloud/atlas)
2. Create a free cluster
3. Click "Connect" → "Connect your application"
4. Copy the connection string and replace `<password>` with your database user password

### 3. Frontend Setup

```bash
# Navigate to frontend directory (from project root)
cd frontend

# Install dependencies
npm install

# Create .env.local file
cp .env.local.example .env.local
```

Edit the `.env.local` file:
```env
NEXT_PUBLIC_API_URL=http://localhost:5000
NEXT_PUBLIC_SOCKET_URL=http://localhost:5000
```

### 4. Running the Application

You need to run both backend and frontend servers.

**Terminal 1 - Backend:**
```bash
cd backend
npm run dev
```

The backend server will start on `http://localhost:5000`

**Terminal 2 - Frontend:**
```bash
cd frontend
npm run dev
```

The frontend will start on `http://localhost:3000`

### 5. Using the Application

1. **Sign Up**:
   - Open `http://localhost:3000`
   - Click "Sign up" and create an account
   - You'll be automatically logged in and redirected to the dashboard

2. **Create a Meeting**:
   - **Instant Meeting**: Click "Start Meeting" to create and join immediately
   - **Scheduled Meeting**: Click "Schedule Meeting", set title and time

3. **Join a Meeting**:
   - Copy the meeting link from the dashboard
   - Share with participants
   - Click "Join" to enter the meeting room

4. **In the Meeting**:
   - Your video will appear automatically
   - Use controls to toggle audio/video
   - Click screen share to share your screen
   - Click the red phone button to leave

## Environment Variables

### Backend (.env)
- `PORT` - Server port (default: 5000)
- `MONGODB_URI` - MongoDB connection string
- `JWT_SECRET` - Secret key for JWT tokens
- `NODE_ENV` - Environment (development/production)
- `FRONTEND_URL` - Frontend URL for CORS

### Frontend (.env.local)
- `NEXT_PUBLIC_API_URL` - Backend API URL
- `NEXT_PUBLIC_SOCKET_URL` - Socket.io server URL

## API Endpoints

### Authentication
- `POST /api/auth/signup` - Register new user
- `POST /api/auth/login` - Login user
- `GET /api/auth/me` - Get current user (protected)

### Meetings
- `POST /api/meetings/create` - Create meeting (protected)
- `GET /api/meetings` - Get user's meetings (protected)
- `GET /api/meetings/:meetingId` - Get meeting details (protected)
- `POST /api/meetings/:meetingId/join` - Join meeting (protected)
- `PUT /api/meetings/:meetingId/end` - End meeting (protected)

## WebRTC Signaling Events

### Client → Server
- `join-room` - Join a meeting room
- `offer` - Send WebRTC offer
- `answer` - Send WebRTC answer
- `ice-candidate` - Send ICE candidate
- `toggle-video` - Toggle video status
- `toggle-audio` - Toggle audio status
- `start-screen-share` - Start screen sharing
- `stop-screen-share` - Stop screen sharing
- `leave-room` - Leave meeting room

### Server → Client
- `existing-users` - List of users already in room
- `user-joined` - New user joined
- `user-left` - User left the room
- `offer` - Receive WebRTC offer
- `answer` - Receive WebRTC answer
- `ice-candidate` - Receive ICE candidate

## Troubleshooting

### Camera/Microphone Permission
- Make sure to allow camera and microphone access when prompted
- Check browser permissions in settings

### Connection Issues
- Ensure both backend and frontend are running
- Check that ports 3000 and 5000 are not in use
- Verify MongoDB connection string is correct

### Video Not Showing
- Try a different browser (Chrome, Firefox, Edge recommended)
- Check WebRTC compatibility
- Make sure you're using HTTPS in production

## Browser Compatibility

- Chrome/Chromium (recommended)
- Firefox
- Edge
- Safari (limited support)

## Production Deployment

For production deployment:

1. Update environment variables with production URLs
2. Use HTTPS for WebRTC to work properly
3. Consider using a TURN server for better connectivity
4. Set `NODE_ENV=production` in backend
5. Build the frontend: `npm run build` then `npm start`

## Security Notes

- Change `JWT_SECRET` to a strong random string
- Use environment variables for all sensitive data
- Enable HTTPS in production
- Implement rate limiting for API endpoints
- Add input validation and sanitization

## Future Enhancements

- Chat functionality
- Recording meetings
- Virtual backgrounds
- Breakout rooms
- Waiting room
- Host controls
- Meeting reactions

## License

MIT

## Support

For issues or questions, please create an issue in the repository.
