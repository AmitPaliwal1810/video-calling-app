import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import { useAuth } from '../context/AuthContext';
import api from '../utils/api';

export default function Dashboard() {
  const router = useRouter();
  const { user, logout, loading } = useAuth();
  const [meetings, setMeetings] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [modalType, setModalType] = useState('instant');
  const [meetingForm, setMeetingForm] = useState({
    title: '',
    scheduledTime: '',
    duration: 60
  });
  const [createdMeeting, setCreatedMeeting] = useState(null);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    } else if (user) {
      fetchMeetings();
    }
  }, [user, loading, router]);

  const fetchMeetings = async () => {
    try {
      const response = await api.get('/meetings');
      setMeetings(response.data);
    } catch (error) {
      console.error('Failed to fetch meetings:', error);
    }
  };

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  const openModal = (type) => {
    setModalType(type);
    setShowModal(true);
    setCreatedMeeting(null);
    setMeetingForm({
      title: type === 'instant' ? 'Instant Meeting' : '',
      scheduledTime: '',
      duration: 60
    });
  };

  const handleCreateMeeting = async (e) => {
    e.preventDefault();

    try {
      const meetingData = {
        title: meetingForm.title,
        type: modalType,
        duration: meetingForm.duration
      };

      if (modalType === 'scheduled') {
        meetingData.scheduledTime = meetingForm.scheduledTime;
      }

      const response = await api.post('/meetings/create', meetingData);
      setCreatedMeeting(response.data);
      fetchMeetings();

      if (modalType === 'instant') {
        // Redirect to meeting room for instant meetings
        setTimeout(() => {
          router.push(`/meeting/${response.data.meeting.meetingId}`);
        }, 2000);
      }
    } catch (error) {
      console.error('Failed to create meeting:', error);
      alert('Failed to create meeting. Please try again.');
    }
  };

  const joinMeeting = (meetingId) => {
    router.push(`/meeting/${meetingId}`);
  };

  const copyMeetingLink = (meetingId) => {
    const link = `${window.location.origin}/meeting/${meetingId}`;
    navigator.clipboard.writeText(link);
    alert('Meeting link copied to clipboard!');
  };

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '100vh'
      }}>
        <p>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="dashboard">
      <nav className="navbar">
        <h1>Video Call App</h1>
        <div className="navbar-right">
          <span className="user-info">Welcome, {user.name}</span>
          <button onClick={handleLogout} className="btn btn-secondary" style={{ width: 'auto', padding: '8px 16px' }}>
            Logout
          </button>
        </div>
      </nav>

      <div className="dashboard-content">
        <div className="meeting-actions">
          <div className="action-card">
            <h3>Instant Meeting</h3>
            <p style={{ marginBottom: '16px', color: '#666' }}>Start a meeting right now</p>
            <button onClick={() => openModal('instant')} className="btn btn-primary">
              Start Meeting
            </button>
          </div>

          <div className="action-card">
            <h3>Schedule Meeting</h3>
            <p style={{ marginBottom: '16px', color: '#666' }}>Plan a meeting for later</p>
            <button onClick={() => openModal('scheduled')} className="btn btn-secondary">
              Schedule Meeting
            </button>
          </div>
        </div>

        <div className="meetings-list">
          <h2>Your Meetings</h2>
          {meetings.length === 0 ? (
            <p style={{ color: '#666', textAlign: 'center', padding: '20px' }}>
              No meetings yet. Create your first meeting above!
            </p>
          ) : (
            meetings.map((meeting) => (
              <div key={meeting._id} className="meeting-item">
                <div className="meeting-info">
                  <h4>{meeting.title}</h4>
                  <p>
                    Status: <strong>{meeting.status}</strong>
                    {meeting.type === 'scheduled' && meeting.scheduledTime && (
                      <> | Scheduled: {new Date(meeting.scheduledTime).toLocaleString()}</>
                    )}
                  </p>
                  <p className="meeting-link">
                    Meeting ID: {meeting.meetingId}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => copyMeetingLink(meeting.meetingId)}
                    className="btn btn-secondary"
                    style={{ width: 'auto', padding: '8px 16px' }}
                  >
                    Copy Link
                  </button>
                  {meeting.status === 'active' || meeting.status === 'scheduled' ? (
                    <button
                      onClick={() => joinMeeting(meeting.meetingId)}
                      className="btn btn-primary"
                      style={{ width: 'auto', padding: '8px 16px' }}
                    >
                      Join
                    </button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={() => !createdMeeting && setShowModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{modalType === 'instant' ? 'Start Instant Meeting' : 'Schedule Meeting'}</h2>

            {createdMeeting ? (
              <div>
                <p style={{ marginBottom: '16px', color: '#4CAF50' }}>
                  Meeting created successfully!
                </p>
                <div className="form-group">
                  <label>Meeting Link:</label>
                  <input
                    type="text"
                    value={createdMeeting.meetingLink}
                    readOnly
                    style={{ backgroundColor: '#f5f5f5' }}
                  />
                </div>
                <div className="modal-actions">
                  <button
                    onClick={() => copyMeetingLink(createdMeeting.meeting.meetingId)}
                    className="btn btn-secondary"
                  >
                    Copy Link
                  </button>
                  {modalType === 'instant' ? (
                    <button
                      onClick={() => router.push(`/meeting/${createdMeeting.meeting.meetingId}`)}
                      className="btn btn-primary"
                    >
                      Join Now
                    </button>
                  ) : (
                    <button onClick={() => setShowModal(false)} className="btn btn-primary">
                      Close
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateMeeting}>
                <div className="form-group">
                  <label>Meeting Title</label>
                  <input
                    type="text"
                    value={meetingForm.title}
                    onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })}
                    required
                  />
                </div>

                {modalType === 'scheduled' && (
                  <div className="form-group">
                    <label>Scheduled Time</label>
                    <input
                      type="datetime-local"
                      value={meetingForm.scheduledTime}
                      onChange={(e) => setMeetingForm({ ...meetingForm, scheduledTime: e.target.value })}
                      required
                    />
                  </div>
                )}

                <div className="form-group">
                  <label>Duration (minutes)</label>
                  <input
                    type="number"
                    value={meetingForm.duration}
                    onChange={(e) => setMeetingForm({ ...meetingForm, duration: parseInt(e.target.value) })}
                    min="15"
                    max="480"
                    required
                  />
                </div>

                <div className="modal-actions">
                  <button type="button" onClick={() => setShowModal(false)} className="btn btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Create Meeting
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
