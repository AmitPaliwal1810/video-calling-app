import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useAuth } from '../../context/AuthContext';
import io from 'socket.io-client';
import Peer from 'simple-peer';
import api from '../../utils/api';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:5000';

export default function MeetingRoom() {
  const router = useRouter();
  const { meetingId } = router.query;
  const { user, loading } = useAuth();

  const [peers, setPeers] = useState([]);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [meeting, setMeeting] = useState(null);

  const socketRef = useRef();
  const userVideoRef = useRef();
  const peersRef = useRef([]);
  const userStreamRef = useRef();
  const screenStreamRef = useRef();
  const isCleaningUpRef = useRef(false);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
      return;
    }

    if (user && meetingId) {
      initializeMeeting();
    }

    // Cleanup on route change (before navigation)
    const handleRouteChange = () => {
      cleanupMeeting();
    };

    router.events.on('routeChangeStart', handleRouteChange);

    return () => {
      cleanupMeeting();
      router.events.off('routeChangeStart', handleRouteChange);
    };
  }, [user, loading, meetingId, router]);

  const initializeMeeting = async () => {
    try {
      // Fetch meeting details
      const response = await api.get(`/meetings/${meetingId}`);
      setMeeting(response.data);

      // Join meeting
      await api.post(`/meetings/${meetingId}/join`);

      // Get user media
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true
      });

      userStreamRef.current = stream;
      if (userVideoRef.current) {
        userVideoRef.current.srcObject = stream;
      }

      // Connect to socket
      socketRef.current = io(SOCKET_URL);

      socketRef.current.on('connect', () => {
        socketRef.current.emit('join-room', {
          roomId: meetingId,
          userId: user.id,
          userName: user.name
        });
      });

      socketRef.current.on('existing-users', (users) => {
        const newPeers = [];

        users.forEach(existingUser => {
          const peer = createPeer(existingUser.socketId, socketRef.current.id, stream);
          peersRef.current.push({
            peerID: existingUser.socketId,
            peer,
            userName: existingUser.userName,
            userId: existingUser.userId
          });
          newPeers.push({
            peerID: existingUser.socketId,
            peer,
            userName: existingUser.userName,
            userId: existingUser.userId
          });
        });

        setPeers(newPeers);
      });

      socketRef.current.on('user-joined', () => {
        // User joined
      });

      socketRef.current.on('offer', (payload) => {
        const peer = addPeer(payload.offer, payload.from, stream);

        peersRef.current.push({
          peerID: payload.from,
          peer,
          userName: 'User',
          userId: payload.from
        });

        setPeers(prevPeers => [...prevPeers, {
          peerID: payload.from,
          peer,
          userName: 'User',
          userId: payload.from
        }]);
      });

      socketRef.current.on('answer', (payload) => {
        const item = peersRef.current.find(p => p.peerID === payload.from);
        if (item) {
          item.peer.signal(payload.answer);
        }
      });

      socketRef.current.on('ice-candidate', (payload) => {
        const item = peersRef.current.find(p => p.peerID === payload.from);
        if (item) {
          item.peer.signal(payload.candidate);
        }
      });

      socketRef.current.on('user-left', (payload) => {
        const peerObj = peersRef.current.find(p => p.peerID === payload.socketId);
        if (peerObj) {
          peerObj.peer.destroy();
        }
        peersRef.current = peersRef.current.filter(p => p.peerID !== payload.socketId);
        setPeers(prevPeers => prevPeers.filter(p => p.peerID !== payload.socketId));
      });

    } catch (error) {
      console.error('Failed to initialize meeting:', error);
      alert('Failed to join meeting. Redirecting to dashboard...');
      router.push('/dashboard');
    }
  };

  const createPeer = (userToSignal, callerID, stream) => {
    const peer = new Peer({
      initiator: true,
      trickle: false,
      stream,
    });

    peer.on('signal', signal => {
      socketRef.current.emit('offer', {
        offer: signal,
        to: userToSignal,
        from: callerID
      });
    });

    return peer;
  };

  const addPeer = (incomingSignal, callerID, stream) => {
    const peer = new Peer({
      initiator: false,
      trickle: false,
      stream,
    });

    peer.on('signal', signal => {
      socketRef.current.emit('answer', {
        answer: signal,
        to: callerID,
        from: socketRef.current.id
      });
    });

    peer.signal(incomingSignal);

    return peer;
  };

  const toggleAudio = () => {
    if (userStreamRef.current) {
      const audioTrack = userStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setAudioEnabled(audioTrack.enabled);
        socketRef.current.emit('toggle-audio', {
          roomId: meetingId,
          userId: user.id,
          enabled: audioTrack.enabled
        });
      }
    }
  };

  const toggleVideo = () => {
    if (userStreamRef.current) {
      const videoTrack = userStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setVideoEnabled(videoTrack.enabled);
        socketRef.current.emit('toggle-video', {
          roomId: meetingId,
          userId: user.id,
          enabled: videoTrack.enabled
        });
      }
    }
  };

  const toggleScreenShare = async () => {
    if (!screenSharing) {
      try {
        const screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: true
        });

        screenStreamRef.current = screenStream;

        // Replace video track for all peers
        const videoTrack = screenStream.getVideoTracks()[0];
        peersRef.current.forEach(({ peer }) => {
          const sender = peer._pc.getSenders().find(s => s.track?.kind === 'video');
          if (sender) {
            sender.replaceTrack(videoTrack);
          }
        });

        // Update local video
        if (userVideoRef.current) {
          userVideoRef.current.srcObject = screenStream;
        }

        setScreenSharing(true);

        socketRef.current.emit('start-screen-share', {
          roomId: meetingId,
          userId: user.id
        });

        // Handle screen share stop
        videoTrack.onended = () => {
          stopScreenShare();
        };

      } catch (error) {
        console.error('Error sharing screen:', error);
      }
    } else {
      stopScreenShare();
    }
  };

  const stopScreenShare = () => {
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach(track => track.stop());
      screenStreamRef.current = null;
    }

    // Switch back to camera
    if (userStreamRef.current) {
      const videoTrack = userStreamRef.current.getVideoTracks()[0];
      peersRef.current.forEach(({ peer }) => {
        const sender = peer._pc.getSenders().find(s => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(videoTrack);
        }
      });

      if (userVideoRef.current) {
        userVideoRef.current.srcObject = userStreamRef.current;
      }
    }

    setScreenSharing(false);

    socketRef.current.emit('stop-screen-share', {
      roomId: meetingId,
      userId: user.id
    });
  };

  const cleanupMeeting = () => {
    if (isCleaningUpRef.current) {
      return;
    }

    isCleaningUpRef.current = true;

    try {
      // Stop all media tracks
      if (userStreamRef.current) {
        userStreamRef.current.getTracks().forEach(track => track.stop());
        userStreamRef.current = null;
      }

      // Stop screen sharing tracks
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach(track => track.stop());
        screenStreamRef.current = null;
      }

      // Clear video element
      if (userVideoRef.current) {
        userVideoRef.current.pause();
        userVideoRef.current.srcObject = null;
      }

      // Destroy peer connections
      peersRef.current.forEach(({ peer }) => {
        if (peer) {
          peer.destroy();
        }
      });
      peersRef.current = [];
      setPeers([]);

      // Disconnect socket
      if (socketRef.current) {
        if (socketRef.current.connected) {
          socketRef.current.emit('leave-room', {
            roomId: meetingId,
            userId: user?.id
          });
        }
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    } catch (error) {
      console.error('Error during cleanup:', error);
    }
  };

  const leaveMeeting = () => {
    cleanupMeeting();
    window.location.href = '/dashboard';
  };

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '100vh'
      }}>
        <p style={{ color: 'white' }}>Loading...</p>
      </div>
    );
  }

  return (
    <div className="video-room">
      <div className="video-header">
        <h2>{meeting?.title || 'Meeting Room'}</h2>
        <span>Meeting ID: {meetingId}</span>
      </div>

      <div className="video-grid">
        {/* Local user video */}
        <div className="video-container">
          <video
            ref={userVideoRef}
            autoPlay
            playsInline
            muted
            style={{ width: '100%', height: '100%' }}
          />
          <div className="video-name">{user?.name} (You)</div>
        </div>

        {/* Remote users videos */}
        {peers.map((peer, index) => (
          <Video key={peer.peerID} peer={peer.peer} userName={peer.userName} />
        ))}
      </div>

      <div className="video-controls">
        <button
          className={`control-btn ${audioEnabled ? 'active' : ''}`}
          onClick={toggleAudio}
          title={audioEnabled ? 'Mute' : 'Unmute'}
        >
          {audioEnabled ? '🎤' : '🔇'}
        </button>

        <button
          className={`control-btn ${videoEnabled ? 'active' : ''}`}
          onClick={toggleVideo}
          title={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
        >
          {videoEnabled ? '📹' : '📷'}
        </button>

        <button
          className={`control-btn ${screenSharing ? 'active' : ''}`}
          onClick={toggleScreenShare}
          title={screenSharing ? 'Stop sharing' : 'Share screen'}
        >
          🖥️
        </button>

        <button
          className="control-btn danger"
          onClick={leaveMeeting}
          title="Leave meeting"
        >
          📞
        </button>
      </div>
    </div>
  );
}

function Video({ peer, userName }) {
  const ref = useRef();

  useEffect(() => {
    peer.on('stream', stream => {
      if (ref.current) {
        ref.current.srcObject = stream;
      }
    });
  }, [peer]);

  return (
    <div className="video-container">
      <video ref={ref} autoPlay playsInline />
      <div className="video-name">{userName}</div>
    </div>
  );
}
