# Quick Start Guide

## Prerequisites
Before you begin, make sure you have:
- Node.js installed (v14 or higher)
- A MongoDB Atlas account (free tier is fine)

## Step 1: Get MongoDB Connection String

1. Go to [MongoDB Atlas](https://www.mongodb.com/cloud/atlas)
2. Sign up or log in
3. Create a new cluster (free tier M0)
4. Click "Connect" on your cluster
5. Choose "Connect your application"
6. Copy the connection string (it looks like: `mongodb+srv://username:<password>@cluster0.xxxxx.mongodb.net/`)
7. Replace `<password>` with your actual database user password

## Step 2: Configure Backend

1. Open `backend/.env` file
2. Replace the `MONGODB_URI` value with your MongoDB connection string:
   ```
   MONGODB_URI=mongodb+srv://your_username:your_password@cluster0.xxxxx.mongodb.net/videocall?retryWrites=true&w=majority
   ```
3. Optionally, change the `JWT_SECRET` to a random string for security

## Step 3: Start the Backend Server

Open a terminal and run:

```bash
cd backend
npm run dev
```

You should see:
```
Server running on port 5000
MongoDB connected successfully
```

## Step 4: Start the Frontend

Open a **new terminal** (keep the backend running) and run:

```bash
cd frontend
npm run dev
```

You should see:
```
ready - started server on 0.0.0.0:3000, url: http://localhost:3000
```

## Step 5: Use the Application

1. Open your browser and go to: `http://localhost:3000`
2. Click **Sign Up** and create an account
3. After signing up, you'll be logged in automatically
4. Click **Start Meeting** to create an instant meeting
5. Allow camera and microphone permissions when prompted
6. Copy the meeting link and share it with others (or open in another browser/tab to test)

## Testing with Multiple Users

To test the video calling feature:

1. **Option 1**: Open the meeting link in a different browser (e.g., Chrome and Firefox)
2. **Option 2**: Open the meeting link in an incognito/private window
3. **Option 3**: Share the link with a friend on the same network

## Common Issues

### "Failed to connect to MongoDB"
- Check your MongoDB connection string in `backend/.env`
- Make sure your IP address is whitelisted in MongoDB Atlas (Network Access)
- Verify your database username and password are correct

### Camera/Microphone Not Working
- Click the lock icon in your browser's address bar
- Allow camera and microphone permissions
- Try refreshing the page

### Port Already in Use
If port 5000 or 3000 is already in use:
- Backend: Change `PORT` in `backend/.env`
- Frontend: Run with `npm run dev -- -p 3001` to use port 3001

## Features to Try

1. **Instant Meeting**: Start a meeting immediately
2. **Scheduled Meeting**: Plan a meeting for later with a specific date/time
3. **Screen Sharing**: Click the screen share button during a call
4. **Mute/Unmute**: Toggle your microphone
5. **Video On/Off**: Toggle your camera
6. **Copy Link**: Share the meeting link with others

## Next Steps

- Read the full [README.md](README.md) for detailed documentation
- Customize the application to fit your needs
- Deploy to production (remember to use HTTPS for WebRTC)

## Support

If you encounter any issues:
1. Check the browser console for error messages
2. Check the terminal output for both backend and frontend
3. Make sure all dependencies are installed correctly
4. Try restarting both servers

Enjoy your video calling application!
