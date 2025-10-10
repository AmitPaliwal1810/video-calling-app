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
  const [isMobile, setIsMobile] = useState(false);

  // Check if screen is mobile size
  useEffect(() => {
    const checkScreenSize = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    
    checkScreenSize();
    window.addEventListener('resize', checkScreenSize);
    
    return () => window.removeEventListener('resize', checkScreenSize);
  }, []);

  // Generate initials from user name
  const getInitials = (name) => {
    if (!name) return '?';
    return name
      .split(' ')
      .map(word => word.charAt(0))
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  // Generate a consistent color for the user based on their name
  const getUserColor = (name) => {
    if (!name) return '#666';
    
    const colors = [
      '#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7',
      '#DDA0DD', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E9',
      '#F8C471', '#82E0AA', '#F1948A', '#85C1E9', '#D7BDE2'
    ];
    
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    
    return colors[Math.abs(hash) % colors.length];
  };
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
            userId: existingUser.userId,
            isMuted: false, // Initialize as not muted
            videoEnabled: true // Initialize as video on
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
        userId: newUser.userId,
        isMuted: false, // Initialize as not muted
        videoEnabled: true // Initialize as video on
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
        userId: payload.userId || payload.from,
        isMuted: false, // Initialize as not muted
        videoEnabled: true // Initialize as video on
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

    // Listen for audio toggle events from other users
    socketRef.current.on('user-toggled-audio', (payload) => {
      console.log('🔊 User toggled audio:', payload.userId, 'enabled:', payload.enabled);
      
      // Find the peer and update their mute status
      const peerObj = peersRef.current.find(p => p.userId === payload.userId);
      if (peerObj) {
        // Update the peer's mute status
        peerObj.isMuted = !payload.enabled;
        console.log(`📢 ${peerObj.userName} is now ${peerObj.isMuted ? 'MUTED' : 'UNMUTED'}`);
        
        // Trigger a re-render by updating the peers state
        setPeers(prevPeers => [...prevPeers]);
      }
    });

    // Listen for video toggle events from other users
    socketRef.current.on('user-toggled-video', (payload) => {
      console.log('📹 User toggled video:', payload.userId, 'enabled:', payload.enabled);
      
      // Find the peer and update their video status
      const peerObj = peersRef.current.find(p => p.userId === payload.userId);
      if (peerObj) {
        // Update the peer's video status
        peerObj.videoEnabled = payload.enabled;
        console.log(`📹 ${peerObj.userName} video is now ${peerObj.videoEnabled ? 'ON' : 'OFF'}`);
        
        // Trigger a re-render by updating the peers state
        setPeers(prevPeers => [...prevPeers]);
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

      // Get user media with specific constraints
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 }
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 44100
        }
      });

      console.log('🎤 User media stream obtained:', {
        active: stream.active,
        id: stream.id,
        videoTracks: stream.getVideoTracks().length,
        audioTracks: stream.getAudioTracks().length,
        audioTrackDetails: stream.getAudioTracks().map(track => ({
          id: track.id,
          enabled: track.enabled,
          muted: track.muted,
          readyState: track.readyState,
          label: track.label,
          settings: track.getSettings()
        }))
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
      },
      // Ensure audio tracks are properly handled
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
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
      
      // Verify audio tracks are being sent
      const senders = peer._pc.getSenders();
      console.log('📤 Audio senders:', senders.filter(s => s.track?.kind === 'audio').map(s => ({
        trackId: s.track?.id,
        enabled: s.track?.enabled,
        readyState: s.track?.readyState
      })));
    });

    peer.on('close', () => {
      console.log('Peer connection closed (initiator)');
    });

    peer.on('stream', (stream) => {
      console.log('🎥 Stream received in createPeer (initiator):', stream.getTracks().length, 'tracks');
      console.log('Stream details in createPeer:', {
        active: stream.active,
        id: stream.id,
        videoTracks: stream.getVideoTracks().map(t => ({ 
          id: t.id,
          enabled: t.enabled, 
          readyState: t.readyState,
          muted: t.muted,
          label: t.label
        })),
        audioTracks: stream.getAudioTracks().map(t => ({ 
          id: t.id,
          enabled: t.enabled, 
          readyState: t.readyState,
          muted: t.muted,
          label: t.label,
          settings: t.getSettings()
        }))
      });
      
      // Verify audio tracks are properly received
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        console.log('🎤 Audio track received successfully:', audioTracks[0].label);
      } else {
        console.warn('⚠️ No audio tracks received in stream');
      }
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
      },
      // Ensure audio tracks are properly handled
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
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
      
      // Verify audio tracks are being sent
      const senders = peer._pc.getSenders();
      console.log('📤 Audio senders:', senders.filter(s => s.track?.kind === 'audio').map(s => ({
        trackId: s.track?.id,
        enabled: s.track?.enabled,
        readyState: s.track?.readyState
      })));
    });

    peer.on('close', () => {
      console.log('Peer connection closed (receiver)');
    });

    peer.on('stream', (stream) => {
      console.log('🎥 Stream received in addPeer (receiver):', stream.getTracks().length, 'tracks');
      console.log('Stream details in addPeer:', {
        active: stream.active,
        id: stream.id,
        videoTracks: stream.getVideoTracks().map(t => ({ 
          id: t.id,
          enabled: t.enabled, 
          readyState: t.readyState,
          muted: t.muted,
          label: t.label
        })),
        audioTracks: stream.getAudioTracks().map(t => ({ 
          id: t.id,
          enabled: t.enabled, 
          readyState: t.readyState,
          muted: t.muted,
          label: t.label,
          settings: t.getSettings()
        }))
      });
      
      // Verify audio tracks are properly received
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        console.log('🎤 Audio track received successfully:', audioTracks[0].label);
      } else {
        console.warn('⚠️ No audio tracks received in stream');
      }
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
          video: true,
          audio: true // Enable audio for screen sharing
        });

        console.log('🖥️ Screen sharing stream obtained:', {
          active: screenStream.active,
          id: screenStream.id,
          videoTracks: screenStream.getVideoTracks().length,
          audioTracks: screenStream.getAudioTracks().length
        });

        screenStreamRef.current = screenStream;

        // Replace video track for all peers (keep audio from original stream)
        const videoTrack = screenStream.getVideoTracks()[0];
        const originalAudioTrack = userStreamRef.current?.getAudioTracks()[0];
        
        peersRef.current.forEach(({ peer }) => {
          const sender = peer._pc.getSenders().find(s => s.track?.kind === 'video');
          if (sender && videoTrack) {
            sender.replaceTrack(videoTrack);
          }
          
          // Ensure audio track is still being sent
          const audioSender = peer._pc.getSenders().find(s => s.track?.kind === 'audio');
          if (audioSender && originalAudioTrack && !audioSender.track) {
            // Re-add audio track if it was removed
            peer.addTrack(originalAudioTrack, userStreamRef.current);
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
    <div className="video-room" style={{ 
      height: '100vh', 
      display: 'flex', 
      flexDirection: 'column',
      overflow: 'hidden'
    }}>
      <div className="video-header" style={{ 
        padding: '10px 20px',
        backgroundColor: '#1a1a1a',
        borderBottom: '1px solid #333'
      }}>
        <h2>{meeting?.title || 'Meeting Room'}</h2>
        <span>Meeting ID: {meetingId}</span>
      </div>

      <div className="video-grid" style={{ 
        display: 'grid', 
        gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', 
        gridTemplateRows: isMobile ? '1fr 1fr' : '1fr 1fr',
        gap: '10px',
        height: 'calc(100vh - 150px)',
        minHeight: '400px',
        maxHeight: 'calc(100vh - 120px)'
      }}>
        {/* Local user video */}
        <div className="video-container" style={{ position: 'relative' }}>
          {/* Video element */}
          <video
            ref={userVideoRef}
            autoPlay
            playsInline
            muted
            style={{ 
              width: '100%', 
              height: '100%',
              display: videoEnabled ? 'block' : 'none'
            }}
          />
          
          {/* Avatar when video is off */}
          {!videoEnabled && (
            <div 
              style={{
                width: '100%',
                height: '100%',
                backgroundColor: getUserColor(user?.name),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                position: 'relative'
              }}
            >
              <div
                style={{
                  width: '120px',
                  height: '120px',
                  borderRadius: '50%',
                  backgroundColor: 'white',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '48px',
                  fontWeight: 'bold',
                  color: '#333',
                  textShadow: '1px 1px 2px rgba(0,0,0,0.1)',
                  border: '3px solid #333',
                  boxShadow: '0 4px 8px rgba(0,0,0,0.2)'
                }}
              >
                {getInitials(user?.name)}
              </div>
            </div>
          )}
          
          <div className="video-name">{user?.name} (You)</div>
        </div>

        {/* Remote users videos - desktop only, show only if users exist */}
        {!isMobile && peers.slice(0, Math.min(3, peers.length)).map((peer) => (
          <Video 
            key={peer.peerID} 
            peer={peer.peer} 
            userName={peer.userName} 
            userId={peer.userId}
            isMuted={peer.isMuted || false}
            videoEnabled={peer.videoEnabled !== false}
            currentUserId={user?.id}
          />
        ))}

        {/* Additional users indicator - only show if there are more users than displayed */}
        {peers.length > (isMobile ? 0 : 3) && (
          <div className="video-container" style={{ 
            position: 'relative',
            backgroundColor: '#333',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '8px'
          }}>
            <div style={{
              fontSize: '48px',
              fontWeight: 'bold',
              color: 'white',
              textShadow: '2px 2px 4px rgba(0,0,0,0.5)'
            }}>
              +{isMobile ? peers.length : peers.length - 3}
            </div>
            <div className="video-name" style={{ 
              position: 'absolute',
              bottom: '10px',
              left: '10px',
              color: 'white',
              fontSize: '14px'
            }}>
              More users
            </div>
          </div>
        )}
      </div>

      <div className="video-controls" style={{
        padding: '15px',
        backgroundColor: '#1a1a1a',
        borderTop: '1px solid #333',
        display: 'flex',
        justifyContent: 'center',
        gap: '15px',
        flexShrink: 0
      }}>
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

function Video({ peer, userName, userId, isMuted, videoEnabled, currentUserId }) {
  const videoRef = useRef();
  const audioRef = useRef();
  const audioContextRef = useRef();
  const analyserRef = useRef();
  const dataArrayRef = useRef();
  const animationFrameRef = useRef();
  const [hasStream, setHasStream] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);

  // Generate initials from user name
  const getInitials = (name) => {
    if (!name) return '?';
    return name
      .split(' ')
      .map(word => word.charAt(0))
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  // Generate a consistent color for the user based on their name
  const getUserColor = (name) => {
    if (!name) return '#666';
    
    const colors = [
      '#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEAA7',
      '#DDA0DD', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E9',
      '#F8C471', '#82E0AA', '#F1948A', '#85C1E9', '#D7BDE2'
    ];
    
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    
    return colors[Math.abs(hash) % colors.length];
  };

  // Check video and audio track status
  const checkTrackStatus = (stream) => {
    if (stream) {
      const videoTracks = stream.getVideoTracks();
      const audioTracks = stream.getAudioTracks();
      
      // Check video status (for local user only)
      if (videoTracks.length > 0 && userId === currentUserId) {
        const videoTrack = videoTracks[0];
        const videoOn = videoTrack.enabled;
        console.log(`${userName} local video status: ${videoOn ? 'ON' : 'OFF'}`);
        
        // Monitor video track changes for local user
        const handleVideoChange = () => {
          const newVideoOn = videoTrack.enabled;
          console.log(`${userName} local video status changed: ${newVideoOn ? 'ON' : 'OFF'}`);
        };
        
        videoTrack.addEventListener('mute', handleVideoChange);
        videoTrack.addEventListener('unmute', handleVideoChange);
      }
      
      // Check audio status (for local user only)
      if (audioTracks.length > 0 && userId === currentUserId) {
        const audioTrack = audioTracks[0];
        const muted = !audioTrack.enabled;
        console.log(`${userName} local mute status: ${muted ? 'MUTED' : 'UNMUTED'}`);
        
        const handleMuteChange = () => {
          const newMuted = !audioTrack.enabled;
          console.log(`${userName} local mute status changed: ${newMuted ? 'MUTED' : 'UNMUTED'}`);
        };
        
        audioTrack.addEventListener('mute', handleMuteChange);
        audioTrack.addEventListener('unmute', handleMuteChange);
      }
    }
  };

  // Audio level detection function
  const setupAudioLevelDetection = (audioStream) => {
    try {
      // Create audio context for analyzing audio levels
      audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioContextRef.current.createMediaStreamSource(audioStream);
      
      // Create analyser node
      analyserRef.current = audioContextRef.current.createAnalyser();
      analyserRef.current.fftSize = 256;
      analyserRef.current.smoothingTimeConstant = 0.3; // Reduced for more responsive detection
      
      // Connect source to analyser
      source.connect(analyserRef.current);
      
      // Create data array for frequency data
      const bufferLength = analyserRef.current.frequencyBinCount;
      dataArrayRef.current = new Uint8Array(bufferLength);
      
      console.log(`🎤 Setting up audio level detection for ${userName}`);
      
      // Start monitoring audio levels
      const monitorAudioLevel = () => {
        if (analyserRef.current && dataArrayRef.current) {
          // Use both frequency and time domain data for better speech detection
          analyserRef.current.getByteFrequencyData(dataArrayRef.current);
          
          // Calculate average audio level from frequency data
          let sum = 0;
          for (let i = 0; i < bufferLength; i++) {
            sum += dataArrayRef.current[i];
          }
          const average = sum / bufferLength;
          const normalizedLevel = average / 255; // Normalize to 0-1
          
          // Also get time domain data for speech detection
          const timeData = new Uint8Array(bufferLength);
          analyserRef.current.getByteTimeDomainData(timeData);
          
          // Calculate RMS (Root Mean Square) for better speech detection
          let rms = 0;
          for (let i = 0; i < bufferLength; i++) {
            const sample = (timeData[i] - 128) / 128; // Convert to -1 to 1 range
            rms += sample * sample;
          }
          rms = Math.sqrt(rms / bufferLength);
          
          // Use the higher of the two values for better detection
          const finalLevel = Math.max(normalizedLevel, rms);
          
          setAudioLevel(finalLevel);
          
          // Determine if user is speaking (lower threshold for better detection)
          const speakingThreshold = 0.03; // Even lower threshold
          const wasSpeaking = isSpeaking;
          const nowSpeaking = finalLevel > speakingThreshold;
          
          if (nowSpeaking !== wasSpeaking) {
            setIsSpeaking(nowSpeaking);
            console.log(`🎤 ${userName} is ${nowSpeaking ? 'SPEAKING' : 'SILENT'} (freq: ${normalizedLevel.toFixed(3)}, rms: ${rms.toFixed(3)}, final: ${finalLevel.toFixed(3)})`);
          }
          
          // Continue monitoring
          animationFrameRef.current = requestAnimationFrame(monitorAudioLevel);
        }
      };
      
      monitorAudioLevel();
      
    } catch (error) {
      console.error(`Error setting up audio level detection for ${userName}:`, error);
    }
  };

  // Cleanup audio level detection
  const cleanupAudioLevelDetection = () => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    if (audioContextRef.current) {
      audioContextRef.current.close();
    }
  };

  useEffect(() => {
    console.log('Video component mounted for:', userName);

    // Check if stream already exists
    if (peer.streams && peer.streams.length > 0) {
      console.log('Stream already available for:', userName);
      const stream = peer.streams[0];
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setHasStream(true);
        videoRef.current.play().catch(err => console.error('Play error:', err));
      }
      
      // Handle audio separately
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0 && audioRef.current) {
        const audioStream = new MediaStream(audioTracks);
        audioRef.current.srcObject = audioStream;
        setHasAudio(true);
        audioRef.current.play().catch(err => console.error('Audio play error:', err));
        
        // Check track status (video and audio)
        checkTrackStatus(stream);
        
        // Setup audio level detection
        setupAudioLevelDetection(audioStream);
      }
    }

    const handleStream = (remoteStream) => {
      console.log('🎥 Received stream event from peer:', userName);
      console.log('Stream active:', remoteStream.active);
      console.log('Stream tracks:', remoteStream.getTracks().length);
      
      const videoTracks = remoteStream.getVideoTracks();
      const audioTracks = remoteStream.getAudioTracks();
      
      console.log('Video tracks:', videoTracks.map(t => ({
        id: t.id,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        label: t.label
      })));
      
      console.log('Audio tracks:', audioTracks.map(t => ({
        id: t.id,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        label: t.label
      })));

      // Handle video
      if (videoRef.current && videoTracks.length > 0) {
        videoRef.current.srcObject = remoteStream;
        setHasStream(true);

        console.log('✅ Set video srcObject for:', userName);

        // Wait a bit then force play
        setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.play()
              .then(() => {
                console.log('▶️ Video playing for:', userName);
              })
              .catch(err => {
                console.error('❌ Error playing video for:', userName, err);
              });
          }
        }, 100);
      }

      // Handle audio separately
      if (audioTracks.length > 0 && audioRef.current) {
        const audioStream = new MediaStream(audioTracks);
        audioRef.current.srcObject = audioStream;
        setHasAudio(true);
        
        // Setup audio level detection
        setupAudioLevelDetection(audioStream);
        
        setTimeout(() => {
          if (audioRef.current) {
            audioRef.current.play()
              .then(() => {
                console.log('🔊 Audio playing for:', userName);
              })
              .catch(err => {
                console.error('❌ Error playing audio for:', userName, err);
              });
          }
        }, 100);
      } else {
        console.warn('⚠️ No audio tracks in stream for:', userName);
      }
      
      // Check track status (video and audio) - call after handling both video and audio
      checkTrackStatus(remoteStream);
    };

    peer.on('stream', handleStream);

    // Also listen for track events
    peer.on('track', (track, stream) => {
      console.log('🎵 Track event received:', track.kind, 'for', userName);
      
      if (track.kind === 'video' && videoRef.current) {
        videoRef.current.srcObject = stream;
        setHasStream(true);
      } else if (track.kind === 'audio' && audioRef.current) {
        const audioStream = new MediaStream([track]);
        audioRef.current.srcObject = audioStream;
        setHasAudio(true);
        
        // Check track status (video and audio)
        checkTrackStatus(stream);
        
        // Setup audio level detection for new track
        setupAudioLevelDetection(audioStream);
        
        audioRef.current.play().catch(err => console.error('Audio track play error:', err));
      }
    });

    // Cleanup
    return () => {
      console.log('Video component unmounting for:', userName);
      peer.off('stream', handleStream);
      
      // Cleanup audio level detection
      cleanupAudioLevelDetection();
      
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      if (audioRef.current) {
        audioRef.current.srcObject = null;
      }
    };
  }, [peer, userName]);

  // SVG Network Icon Component
  const NetworkIcon = ({ isActive }) => (
    <svg 
      width="24" 
      height="24" 
      viewBox="0 0 24 24" 
      fill="none" 
      style={{
        opacity: isActive ? 1 : 0.4,
        transition: 'opacity 0.3s ease'
      }}
    >
      {/* Center dot */}
      <circle 
        cx="12" 
        cy="12" 
        r="3" 
        fill={isActive ? "#4CAF50" : "#666"}
        style={{
          animation: isActive ? 'networkPulse 1.5s infinite' : 'none'
        }}
      />
      {/* First wave */}
      <circle 
        cx="12" 
        cy="12" 
        r="6" 
        stroke={isActive ? "#4CAF50" : "#666"}
        strokeWidth="2"
        fill="none"
        style={{
          animation: isActive ? 'networkPulse 1.5s infinite 0.2s' : 'none',
          opacity: isActive ? 0.8 : 0.3
        }}
      />
      {/* Second wave */}
      <circle 
        cx="12" 
        cy="12" 
        r="9" 
        stroke={isActive ? "#4CAF50" : "#666"}
        strokeWidth="2"
        fill="none"
        style={{
          animation: isActive ? 'networkPulse 1.5s infinite 0.4s' : 'none',
          opacity: isActive ? 0.6 : 0.2
        }}
      />
      {/* Third wave */}
      <circle 
        cx="12" 
        cy="12" 
        r="12" 
        stroke={isActive ? "#4CAF50" : "#666"}
        strokeWidth="2"
        fill="none"
        style={{
          animation: isActive ? 'networkPulse 1.5s infinite 0.6s' : 'none',
          opacity: isActive ? 0.4 : 0.1
        }}
      />
    </svg>
  );

  return (
    <div className="video-container" style={{ position: 'relative' }}>
      {/* Video element */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={true} // Mute video element to prevent echo
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          backgroundColor: '#000',
          display: videoEnabled ? 'block' : 'none'
        }}
      />
      
      {/* Avatar when video is off */}
      {!videoEnabled && (
        <div 
          style={{
            width: '100%',
            height: '100%',
            backgroundColor: getUserColor(userName),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative'
          }}
        >
          <div
            style={{
              width: '120px',
              height: '120px',
              borderRadius: '50%',
              backgroundColor: 'white',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '48px',
              fontWeight: 'bold',
              color: '#333',
              textShadow: '1px 1px 2px rgba(0,0,0,0.1)',
              border: '3px solid #333',
              boxShadow: '0 4px 8px rgba(0,0,0,0.2)'
            }}
          >
            {getInitials(userName)}
          </div>
        </div>
      )}
      
      {/* Separate audio element for better audio handling */}
      <audio
        ref={audioRef}
        autoPlay
        playsInline
        muted={false}
        style={{ display: 'none' }}
      />
      
      {/* Top-right indicator - show when muted or for debug */}
      {(isMuted || hasAudio) && (
        <div 
          style={{
            position: 'absolute',
            top: '10px',
            right: '10px',
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            borderRadius: '50%',
            padding: '8px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10,
            border: isMuted ? '2px solid #f44336' : '2px solid #4CAF50'
          }}
        >
          <div style={{ 
            fontSize: '16px',
            color: isMuted ? '#f44336' : '#4CAF50',
            fontWeight: 'bold'
          }}>
            {isMuted ? '🔇' : '🎤'}
          </div>
        </div>
      )}
      
      
      <div className="video-name" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexDirection: 'column', alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span>{userName} {hasStream ? '🟢' : '🔴'} {hasAudio ? '🔊' : '🔇'}</span>
          {/* Network icon for speaking indicator */}
          {hasAudio && (
            <NetworkIcon isActive={isSpeaking} />
          )}
        </div>
        {/* Debug info */}
        {hasAudio && (
          <div style={{ 
            fontSize: '10px', 
            color: '#ccc', 
            fontFamily: 'monospace'
          }}>
            Muted: {isMuted ? 'YES' : 'NO'} | Speaking: {isSpeaking ? 'YES' : 'NO'} | Level: {audioLevel.toFixed(3)}
          </div>
        )}
      </div>
    </div>
  );
}
