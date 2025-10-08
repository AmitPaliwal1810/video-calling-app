import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useAuth } from '../../context/AuthContext';
import io from 'socket.io-client';
import Peer from 'simple-peer';
import api from '../../utils/api';

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:5001';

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
  const isInitializedRef = useRef(false);
  const socketListenersSetupRef = useRef(false);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
      return;
    }

    if (user && meetingId && !isInitializedRef.current) {
      isInitializedRef.current = true;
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

  const setupSocketListeners = () => {
    if (socketListenersSetupRef.current) {
      console.log('⚠️ Socket listeners already set up, skipping...');
      return;
    }

    console.log('✅ Setting up socket listeners (first time only)');
    socketListenersSetupRef.current = true;

    socketRef.current.on('connect', () => {
      console.log('Socket connected, joining room:', meetingId);
      socketRef.current.emit('join-room', {
        roomId: meetingId,
        userId: user.id,
        userName: user.name
      });
    });

    socketRef.current.on('existing-users', (users) => {
      console.log('🔄 Existing users in room:', users);
      console.log('My socket ID:', socketRef.current.id);
      console.log('My stream tracks:', userStreamRef.current?.getTracks().length);

      // FORCE CLEAN STATE - Destroy ALL existing peers
      console.log('🧹 Destroying all existing peer connections...');
      peersRef.current.forEach(({ peer }) => {
        if (peer) {
          peer.destroy();
        }
      });
      peersRef.current = [];
      setPeers([]);

      const newPeers = [];

      users.forEach(existingUser => {
        // CRITICAL: Only create peer if we don't already have one for this user
        const existingPeer = peersRef.current.find(p => p.userId === existingUser.userId);
        if (existingPeer) {
          console.log('⚠️  Peer already exists for user:', existingUser.userName, '- skipping');
          return;
        }

        // ONLY CREATE PEER IF MY SOCKET ID IS LOWER (prevents duplicate connections)
        const shouldInitiate = socketRef.current.id < existingUser.socketId;

        if (shouldInitiate) {
          console.log('🆕 Creating INITIATOR peer for existing user:', existingUser.userName, '(my ID is lower)');
          const peer = createPeer(existingUser.socketId, socketRef.current.id, userStreamRef.current);

          if (!peer) {
            console.error('❌ Failed to create peer for:', existingUser.userName);
            return;
          }

          const peerObj = {
            peerID: existingUser.socketId,
            peer,
            userName: existingUser.userName,
            userId: existingUser.userId
          };

          peersRef.current.push(peerObj);
          newPeers.push(peerObj);
        } else {
          console.log('⏳ Waiting for existing user to initiate:', existingUser.userName, '(their ID is lower)');
        }
      });

      console.log(`✅ Created ${newPeers.length} fresh peer connections`);
      setPeers(newPeers);
    });

    socketRef.current.on('user-joined', (newUser) => {
      console.log('👤 New user joined:', newUser.userName, 'socketId:', newUser.socketId);
      console.log('My socket ID:', socketRef.current.id);

      // CRITICAL: Check if peer already exists for this user
      const existingPeer = peersRef.current.find(p => p.userId === newUser.userId);
      if (existingPeer) {
        console.log('⚠️  Peer already exists for new user:', newUser.userName, '- destroying old one');
        existingPeer.peer.destroy();
        peersRef.current = peersRef.current.filter(p => p.userId !== newUser.userId);
        setPeers(prevPeers => prevPeers.filter(p => p.userId !== newUser.userId));
      }

      // ONLY CREATE PEER IF MY SOCKET ID IS LOWER (prevents duplicate connections)
      const shouldInitiate = socketRef.current.id < newUser.socketId;

      if (!shouldInitiate) {
        console.log('⏳ New user will initiate connection (their ID is lower). Waiting for offer...');
        return;
      }

      console.log('📞 I will CREATE OFFER to new user (my ID is lower)');

      // CREATE PEER as INITIATOR
      console.log('🆕 Creating INITIATOR peer for new user:', newUser.userName);
      const peer = createPeer(newUser.socketId, socketRef.current.id, userStreamRef.current);

      if (!peer) {
        console.error('❌ Failed to create peer for new user:', newUser.userName);
        return;
      }

      const newPeerObj = {
        peerID: newUser.socketId,
        peer,
        userName: newUser.userName,
        userId: newUser.userId
      };

      peersRef.current.push(newPeerObj);
      setPeers(prevPeers => [...prevPeers, newPeerObj]);

      console.log(`✅ Created initiator peer for new user. Total peers: ${peersRef.current.length}`);
    });

    socketRef.current.on('offer', (payload) => {
      console.log('Received offer from:', payload.from, 'userName:', payload.userName);
      console.log('Current peers:', peersRef.current.map(p => p.peerID));
      console.log('My stream tracks:', userStreamRef.current?.getTracks().length);

      // Check if peer already exists - if so, ignore duplicate offer
      const existingPeer = peersRef.current.find(p => p.peerID === payload.from);
      if (existingPeer) {
        console.log('Peer already exists for:', payload.from, '- ignoring duplicate offer');
        return;
      }

      const peer = addPeer(payload.offer, payload.from, userStreamRef.current);

      if (!peer) {
        console.error('Failed to create peer for offer from:', payload.from);
        return;
      }

      const newPeerObj = {
        peerID: payload.from,
        peer,
        userName: payload.userName || 'User',
        userId: payload.userId || payload.from
      };

      peersRef.current.push(newPeerObj);

      setPeers(prevPeers => [...prevPeers, newPeerObj]);
    });

    socketRef.current.on('answer', (payload) => {
      console.log('📥 Received answer from:', payload.from);
      console.log('Current peers:', peersRef.current.map(p => ({ id: p.peerID, name: p.userName })));

      const item = peersRef.current.find(p => p.peerID === payload.from);
      if (item && item.peer) {
        try {
          console.log('✅ Signaling answer to peer:', payload.from);
          item.peer.signal(payload.answer);
          console.log('✅ Answer signaled successfully');
        } catch (error) {
          console.error('❌ Error handling answer:', error);
        }
      } else {
        console.error('❌ Peer not found for answer from:', payload.from);
        console.error('Available peers:', peersRef.current.map(p => p.peerID));
      }
    });

    socketRef.current.on('ice-candidate', (payload) => {
      console.log('Received ICE candidate from:', payload.from);
      const item = peersRef.current.find(p => p.peerID === payload.from);
      if (item && item.peer) {
        try {
          item.peer.signal(payload.candidate);
        } catch (error) {
          console.error('Error handling ICE candidate:', error);
        }
      } else {
        console.error('Peer not found for ICE candidate from:', payload.from);
      }
    });

    socketRef.current.on('user-left', (payload) => {
      console.log('🚪 User left:', payload.socketId, 'userId:', payload.userId);

      const peerObj = peersRef.current.find(p => p.peerID === payload.socketId);
      if (peerObj) {
        console.log('🗑️  Destroying peer connection for:', peerObj.userName);
        peerObj.peer.destroy();

        // Remove from refs and state
        peersRef.current = peersRef.current.filter(p => p.peerID !== payload.socketId);
        setPeers(prevPeers => prevPeers.filter(p => p.peerID !== payload.socketId));

        console.log(`✅ Peer removed. ${peersRef.current.length} peers remaining`);
      } else {
        console.log('⚠️  No peer found for departed user:', payload.socketId);
      }
    });
  };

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

      // ALWAYS create a fresh socket connection
      console.log('🔌 Creating FRESH socket connection for meeting');
      
      // Clean up any existing socket
      if (socketRef.current) {
        console.log('🧹 Cleaning up existing socket before creating new one');
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }

      // Reset flags
      socketListenersSetupRef.current = false;
      
      // Create new socket
      socketRef.current = io(SOCKET_URL, {
        forceNew: true,
        reconnection: false,
        transports: ['websocket', 'polling']
      });

      setupSocketListeners();

    } catch (error) {
      console.error('Failed to initialize meeting:', error);
      alert('Failed to join meeting. Redirecting to dashboard...');
      router.push('/dashboard');
    }
  };

  const createPeer = (userToSignal, callerID, stream) => {
    console.log('📤 Creating peer (initiator) with stream:', stream?.getTracks().length, 'tracks');

    if (!stream) {
      console.error('❌ No stream available for createPeer!');
      return null;
    }

    console.log('Stream details:', {
      active: stream?.active,
      id: stream?.id,
      videoTracks: stream?.getVideoTracks().length,
      audioTracks: stream?.getAudioTracks().length
    });

    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ];

    // Add TURN server if configured
    if (process.env.NEXT_PUBLIC_TURN_URL) {
      iceServers.push({
        urls: process.env.NEXT_PUBLIC_TURN_URL,
        username: process.env.NEXT_PUBLIC_TURN_USERNAME,
        credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL
      });
    }

    const peer = new Peer({
      initiator: true,
      trickle: true,
      stream,
      config: {
        iceServers
      }
    });

    peer.on('signal', signal => {
      console.log('📡 Sending signal from initiator:', signal.type || 'candidate');
      if (signal.type === 'offer') {
        console.log(`📤 Sending offer to socket: ${userToSignal}, from: ${callerID}`);
        socketRef.current.emit('offer', {
          offer: signal,
          to: userToSignal,
          from: callerID,
          userName: user.name,
          userId: user.id
        });
      } else if (signal.type === 'answer') {
        socketRef.current.emit('answer', {
          answer: signal,
          to: userToSignal,
          from: callerID
        });
      } else if (signal.candidate) {
        socketRef.current.emit('ice-candidate', {
          candidate: signal,
          to: userToSignal,
          from: callerID
        });
      }
    });

    peer.on('error', (err) => {
      console.error('Peer connection error:', err);
    });

    peer.on('connect', () => {
      console.log('✅ Peer connected successfully (initiator)');
      console.log('Peer connection state:', peer._pc?.connectionState);
      console.log('ICE connection state:', peer._pc?.iceConnectionState);
      console.log('Signaling state:', peer._pc?.signalingState);
    });

    peer.on('close', () => {
      console.log('Peer connection closed (initiator)');
    });

    peer.on('stream', (stream) => {
      console.log('🎥 Stream received in createPeer (initiator):', stream.getTracks().length, 'tracks');
      console.log('Stream details in createPeer:', {
        active: stream.active,
        id: stream.id,
        videoTracks: stream.getVideoTracks().map(t => ({ enabled: t.enabled, readyState: t.readyState })),
        audioTracks: stream.getAudioTracks().map(t => ({ enabled: t.enabled, readyState: t.readyState }))
      });
    });

    peer.on('track', (track, stream) => {
      console.log('🎵 Track added to createPeer (initiator):', track.kind, 'readyState:', track.readyState);
    });

    return peer;
  };

  const addPeer = (incomingSignal, callerID, stream) => {
    console.log('📥 Adding peer (receiver) with stream:', stream?.getTracks().length, 'tracks');

    if (!stream) {
      console.error('❌ No stream available for addPeer!');
      return null;
    }

    console.log('Stream details:', {
      active: stream?.active,
      id: stream?.id,
      videoTracks: stream?.getVideoTracks().length,
      audioTracks: stream?.getAudioTracks().length
    });

    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ];

    // Add TURN server if configured
    if (process.env.NEXT_PUBLIC_TURN_URL) {
      iceServers.push({
        urls: process.env.NEXT_PUBLIC_TURN_URL,
        username: process.env.NEXT_PUBLIC_TURN_USERNAME,
        credential: process.env.NEXT_PUBLIC_TURN_CREDENTIAL
      });
    }

    const peer = new Peer({
      initiator: false,
      trickle: true,
      stream,
      config: {
        iceServers
      }
    });

    peer.on('signal', signal => {
      console.log('📡 Sending signal from receiver:', signal.type || 'candidate', 'to:', callerID);
      if (signal.type === 'answer') {
        console.log('✅ Sending answer back to:', callerID);
        socketRef.current.emit('answer', {
          answer: signal,
          to: callerID,
          from: socketRef.current.id
        });
      } else if (signal.type === 'offer') {
        console.log('⚠️ Receiver sending offer (unusual)');
        socketRef.current.emit('offer', {
          offer: signal,
          to: callerID,
          from: socketRef.current.id
        });
      } else if (signal.candidate) {
        console.log('🧊 Sending ICE candidate to:', callerID);
        socketRef.current.emit('ice-candidate', {
          candidate: signal,
          to: callerID,
          from: socketRef.current.id
        });
      }
    });

    peer.on('error', (err) => {
      console.error('Peer connection error:', err);
    });

    peer.on('connect', () => {
      console.log('✅ Peer connected successfully (receiver)');
      console.log('Peer connection state:', peer._pc?.connectionState);
      console.log('ICE connection state:', peer._pc?.iceConnectionState);
      console.log('Signaling state:', peer._pc?.signalingState);
    });

    peer.on('close', () => {
      console.log('Peer connection closed (receiver)');
    });

    peer.on('stream', (stream) => {
      console.log('🎥 Stream received in addPeer (receiver):', stream.getTracks().length, 'tracks');
      console.log('Stream details in addPeer:', {
        active: stream.active,
        id: stream.id,
        videoTracks: stream.getVideoTracks().map(t => ({ enabled: t.enabled, readyState: t.readyState })),
        audioTracks: stream.getAudioTracks().map(t => ({ enabled: t.enabled, readyState: t.readyState }))
      });
    });

    peer.on('track', (track, stream) => {
      console.log('🎵 Track added to addPeer (receiver):', track.kind, 'readyState:', track.readyState);
    });

    console.log('📨 Signaling incoming offer to peer');
    peer.signal(incomingSignal);

    // Verify stream is added
    console.log('✅ Peer created with stream:', peer.streams?.length || 0, 'streams');

    return peer;
  };

  const toggleAudio = () => {
    if (userStreamRef.current && socketRef.current) {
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
    if (userStreamRef.current && socketRef.current) {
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

        if (socketRef.current) {
          socketRef.current.emit('start-screen-share', {
            roomId: meetingId,
            userId: user.id
          });
        }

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

    if (socketRef.current) {
      socketRef.current.emit('stop-screen-share', {
        roomId: meetingId,
        userId: user.id
      });
    }
  };

  const cleanupMeeting = () => {
    if (isCleaningUpRef.current) {
      return;
    }

    console.log('🧹 Starting comprehensive meeting cleanup...');
    isCleaningUpRef.current = true;

    try {
      // Stop all media tracks
      if (userStreamRef.current) {
        console.log('🛑 Stopping user media tracks');
        userStreamRef.current.getTracks().forEach(track => {
          track.stop();
          console.log(`Stopped ${track.kind} track:`, track.id);
        });
        userStreamRef.current = null;
      }

      // Stop screen sharing tracks
      if (screenStreamRef.current) {
        console.log('🛑 Stopping screen sharing tracks');
        screenStreamRef.current.getTracks().forEach(track => {
          track.stop();
          console.log(`Stopped screen ${track.kind} track:`, track.id);
        });
        screenStreamRef.current = null;
      }

      // Clear video element
      if (userVideoRef.current) {
        userVideoRef.current.pause();
        userVideoRef.current.srcObject = null;
      }

      // Destroy ALL peer connections
      console.log('🗑️  Destroying', peersRef.current.length, 'peer connections');
      peersRef.current.forEach(({ peer, userName }) => {
        if (peer) {
          console.log(`Destroying peer for: ${userName}`);
          peer.destroy();
        }
      });
      peersRef.current = [];
      setPeers([]);

      // Disconnect socket and notify server
      if (socketRef.current) {
        if (socketRef.current.connected) {
          console.log('📤 Emitting leave-room event to server');
          socketRef.current.emit('leave-room', {
            roomId: meetingId,
            userId: user?.id
          });
          
          // Give server time to process the leave event
          setTimeout(() => {
            socketRef.current.removeAllListeners();
            socketRef.current.disconnect();
            socketRef.current = null;
          }, 100);
        } else {
          socketRef.current.removeAllListeners();
          socketRef.current.disconnect();
          socketRef.current = null;
        }
      }

      // Reset all flags
      isInitializedRef.current = false;
      socketListenersSetupRef.current = false;
      isCleaningUpRef.current = false;
      
      console.log('✅ Meeting cleanup completed successfully');
    } catch (error) {
      console.error('❌ Error during cleanup:', error);
      isCleaningUpRef.current = false;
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
        {peers.map((peer) => (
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
  const [hasStream, setHasStream] = useState(false);

  useEffect(() => {
    console.log('Video component mounted for:', userName);

    // Check if stream already exists
    if (peer.streams && peer.streams.length > 0) {
      console.log('Stream already available for:', userName);
      if (ref.current) {
        ref.current.srcObject = peer.streams[0];
        setHasStream(true);
        ref.current.play().catch(err => console.error('Play error:', err));
      }
    }

    const handleStream = (remoteStream) => {
      console.log('🎥 Received stream event from peer:', userName);
      console.log('Stream active:', remoteStream.active);
      console.log('Stream tracks:', remoteStream.getTracks().length);
      console.log('Video tracks:', remoteStream.getVideoTracks().map(t => ({
        id: t.id,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        label: t.label
      })));
      console.log('Audio tracks:', remoteStream.getAudioTracks().map(t => ({
        id: t.id,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        label: t.label
      })));

      if (ref.current) {
        // Set the stream
        ref.current.srcObject = remoteStream;
        setHasStream(true);

        console.log('✅ Set srcObject for:', userName);

        // Wait a bit then force play
        setTimeout(() => {
          if (ref.current) {
            ref.current.play()
              .then(() => {
                console.log('▶️ Video playing for:', userName);
              })
              .catch(err => {
                console.error('❌ Error playing video for:', userName, err);
              });
          }
        }, 100);
      } else {
        console.error('❌ ref.current is null for:', userName);
      }
    };

    peer.on('stream', handleStream);

    // Also listen for track events
    peer.on('track', (track, stream) => {
      console.log('🎵 Track event received:', track.kind, 'for', userName);
      if (ref.current && ref.current.srcObject !== stream) {
        ref.current.srcObject = stream;
        setHasStream(true);
      }
    });

    // Cleanup
    return () => {
      console.log('Video component unmounting for:', userName);
      peer.off('stream', handleStream);
      if (ref.current) {
        ref.current.srcObject = null;
      }
    };
  }, [peer, userName]);

  return (
    <div className="video-container">
      <video
        ref={ref}
        autoPlay
        playsInline
        muted={false}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          backgroundColor: '#000',
          display: 'block'
        }}
      />
      <div className="video-name">{userName} {hasStream ? '🟢' : '🔴'}</div>
    </div>
  );
}
