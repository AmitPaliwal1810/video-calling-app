const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { v4: uuidv4 } = require('uuid');
const Meeting = require('../models/Meeting');
const auth = require('../middleware/auth');

// @route   POST /api/meetings/create
// @desc    Create a new meeting (instant or scheduled)
// @access  Private
router.post(
  '/create',
  [
    auth,
    body('title').notEmpty().withMessage('Title is required'),
    body('type').isIn(['instant', 'scheduled']).withMessage('Type must be instant or scheduled'),
    body('scheduledTime').optional().isISO8601().withMessage('Invalid date format'),
    body('duration').optional().isNumeric().withMessage('Duration must be a number')
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { title, type, scheduledTime, duration } = req.body;

      // Generate unique meeting ID
      const meetingId = uuidv4();

      const meetingData = {
        meetingId,
        title,
        host: req.userId,
        type,
        duration: duration || 60,
        status: type === 'instant' ? 'active' : 'scheduled'
      };

      if (type === 'scheduled' && scheduledTime) {
        meetingData.scheduledTime = new Date(scheduledTime);
      }

      if (type === 'instant') {
        meetingData.startedAt = new Date();
      }

      const meeting = new Meeting(meetingData);
      await meeting.save();

      const populatedMeeting = await Meeting.findById(meeting._id).populate('host', 'name email');

      res.status(201).json({
        meeting: populatedMeeting,
        meetingLink: `${process.env.FRONTEND_URL}/meeting/${meetingId}`
      });
    } catch (error) {
      console.error('Create meeting error:', error);
      res.status(500).json({ message: 'Server error' });
    }
  }
);

// @route   GET /api/meetings
// @desc    Get all meetings for current user
// @access  Private
router.get('/', auth, async (req, res) => {
  try {
    const meetings = await Meeting.find({
      $or: [
        { host: req.userId },
        { participants: req.userId }
      ]
    })
      .populate('host', 'name email')
      .populate('participants', 'name email')
      .sort({ createdAt: -1 });

    res.json(meetings);
  } catch (error) {
    console.error('Get meetings error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   GET /api/meetings/:meetingId
// @desc    Get meeting by ID
// @access  Private
router.get('/:meetingId', auth, async (req, res) => {
  try {
    const meeting = await Meeting.findOne({ meetingId: req.params.meetingId })
      .populate('host', 'name email')
      .populate('participants', 'name email');

    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    res.json(meeting);
  } catch (error) {
    console.error('Get meeting error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   POST /api/meetings/:meetingId/join
// @desc    Join a meeting
// @access  Private
router.post('/:meetingId/join', auth, async (req, res) => {
  try {
    const meeting = await Meeting.findOne({ meetingId: req.params.meetingId });

    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    // Add user to participants if not already added
    if (!meeting.participants.includes(req.userId) && meeting.host.toString() !== req.userId) {
      meeting.participants.push(req.userId);
      await meeting.save();
    }

    const populatedMeeting = await Meeting.findById(meeting._id)
      .populate('host', 'name email')
      .populate('participants', 'name email');

    res.json(populatedMeeting);
  } catch (error) {
    console.error('Join meeting error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// @route   PUT /api/meetings/:meetingId/end
// @desc    End a meeting
// @access  Private
router.put('/:meetingId/end', auth, async (req, res) => {
  try {
    const meeting = await Meeting.findOne({ meetingId: req.params.meetingId });

    if (!meeting) {
      return res.status(404).json({ message: 'Meeting not found' });
    }

    if (meeting.host.toString() !== req.userId) {
      return res.status(403).json({ message: 'Only the host can end the meeting' });
    }

    meeting.status = 'completed';
    meeting.endedAt = new Date();
    await meeting.save();

    res.json({ message: 'Meeting ended successfully', meeting });
  } catch (error) {
    console.error('End meeting error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
