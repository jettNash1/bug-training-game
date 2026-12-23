const express = require('express');
const router = express.Router();
const User = require('../models/user.model');
const Setting = require('../models/setting.model');
const jwt = require('jsonwebtoken');
const auth = require('../middleware/auth');
const bcrypt = require('bcryptjs');
const { getOrCreateCatalog } = require('../utils/quiz-catalog');

function getCorrectOption(scenario) {
    const options = Array.isArray(scenario?.options) ? scenario.options : [];
    if (!options.length) {
        return null;
    }
    return options.reduce((best, option) =>
        (Number(option?.experience) > Number(best?.experience) ? option : best)
    , options[0]);
}

function isSameOption(selectedAnswer, correctOption) {
    if (!selectedAnswer || !correctOption) {
        return false;
    }
    if (
        selectedAnswer.originalIndex != null
        && correctOption.originalIndex != null
        && Number(selectedAnswer.originalIndex) === Number(correctOption.originalIndex)
    ) {
        return true;
    }
    const selectedText = String(selectedAnswer.text || '').trim();
    const correctText = String(correctOption.text || '').trim();
    return Boolean(selectedText && correctText && selectedText === correctText);
}

function isHistoryItemCorrect(item) {
    if (!item || item.timedOut === true || item.selectedAnswer?.isTimeout === true) {
        return false;
    }
    const correctOption = getCorrectOption(item.scenario);
    if (correctOption) {
        return isSameOption(item.selectedAnswer, correctOption);
    }
    return item.isCorrect === true;
}

function calculateScoreFromHistory(questionHistory) {
    if (!Array.isArray(questionHistory) || questionHistory.length === 0) {
        return 0;
    }
    const correct = questionHistory.filter(isHistoryItemCorrect).length;
    return Math.round((correct / questionHistory.length) * 100);
}

// Register new user
router.post('/register', async (req, res) => {
    console.log('Register attempt:', { 
        body: req.body,
        contentType: req.headers['content-type']
    });

    try {
        const { username, password } = req.body;
        
        if (!username || !password) {
            console.log('Missing credentials:', { username: !!username, password: !!password });
            return res.status(400).json({ 
                success: false,
                message: 'Username and password are required' 
            });
        }

        // Check if user exists
        let user = await User.findOne({ username });
        
        if (user) {
            console.log('User already exists:', username);
            return res.status(409).json({ 
                success: false,
                message: 'User already exists' 
            });
        }

        // Create new user
        user = new User({
            username,
            password,
            quizResults: []
        });

        await user.save();
        console.log('User created successfully:', username);

        // Create tokens
        const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
        const refreshToken = jwt.sign({ id: user._id }, process.env.JWT_REFRESH_SECRET, { expiresIn: '7d' });

        res.status(201).json({ 
            success: true,
            message: 'User registered successfully',
            token,
            refreshToken,
            username: user.username
        });
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ 
            success: false,
            message: 'Server error during registration',
            error: process.env.NODE_ENV === 'production' ? null : error.message
        });
    }
});

// Login user
router.post('/login', async (req, res) => {
    try {
        console.log('Login attempt:', { 
            hasUsername: !!req.body.username,
            origin: req.get('origin'),
            contentType: req.get('content-type'),
            method: req.method
        });

        const { username, password } = req.body;
        
        if (!username || !password) {
            console.log('Missing credentials:', { hasUsername: !!username, hasPassword: !!password });
            return res.status(400).json({ 
                success: false,
                message: 'Username and password are required' 
            });
        }

        // Find user
        const user = await User.findOne({ username });
        if (!user) {
            console.log('User not found:', username);
            return res.status(401).json({ 
                success: false,
                message: 'Invalid credentials' 
            });
        }

        // Check password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            console.log('Invalid password for user:', username);
            return res.status(401).json({ 
                success: false,
                message: 'Invalid credentials' 
            });
        }

        // Create tokens
        const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '24h' });
        const refreshToken = jwt.sign({ id: user._id }, process.env.JWT_REFRESH_SECRET, { expiresIn: '7d' });

        // Log successful login
        console.log('Login successful:', {
            username,
            hasToken: !!token,
            hasRefreshToken: !!refreshToken
        });

        // Return success with CORS headers
        res.set({
            'Access-Control-Allow-Origin': req.get('origin') || '*',
            'Access-Control-Allow-Credentials': 'true'
        }).json({ 
            success: true,
            token,
            refreshToken,
            username: user.username
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ 
            success: false,
            message: 'Server error during login',
            error: process.env.NODE_ENV === 'production' ? undefined : error.message
        });
    }
});

// Get quiz results for a specific user
router.get('/:username/quiz-results', async (req, res) => {
    try {
        console.log('Getting quiz results for user:', req.params.username);
        const user = await User.findOne({ username: req.params.username });
        
        if (!user) {
            console.log('User not found:', req.params.username);
            return res.json({ 
                success: true, 
                data: [] 
            });
        }
        
        console.log('Returning quiz results:', user.quizResults);
        res.json({ 
            success: true, 
            data: user.quizResults 
        });
    } catch (error) {
        console.error('Error getting quiz results:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Save quiz results (protected route)
router.post('/quiz-results', auth, async (req, res) => {
    try {
        const { quizName, score, experience, questionHistory } = req.body;
        const user = await User.findById(req.user.id);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const quizData = {
            quizName,
            score: Math.round(score),
            experience: Math.round(experience || score),
            questionHistory: questionHistory || [],
            completedAt: new Date()
        };

        // Find and update or add new quiz result
        const existingIndex = user.quizResults.findIndex(r => r.quizName === quizName);
        if (existingIndex !== -1) {
            // Only update if new score is higher
            if (score > user.quizResults[existingIndex].score) {
                user.quizResults[existingIndex] = quizData;
            }
        } else {
            user.quizResults.push(quizData);
        }

        await user.save();
        res.json({ success: true, data: user.quizResults });
    } catch (error) {
        console.error('Error saving quiz result:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to save quiz result',
            error: error.message 
        });
    }
});

// Get all quiz results for authenticated user
router.get('/quiz-results', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        res.json({ success: true, data: user.quizResults });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// Add this route to handle saving quiz results
router.post('/:username/quiz-results', async (req, res) => {
    try {
        console.log('Saving quiz result for user:', req.params.username);
        console.log('Quiz data:', req.body);
        
        const { quizName, score, answers } = req.body;
        const user = await User.findOne({ username: req.params.username });
        
        if (!user) {
            console.log('User not found:', req.params.username);
            return res.status(404).json({ 
                success: false, 
                message: 'User not found' 
            });
        }

        // Add new quiz result
        const quizResult = {
            quizName,
            score,
            completedAt: new Date(),
            answers: answers || []
        };

        // Check if quiz result already exists
        const existingIndex = user.quizResults.findIndex(r => r.quizName === quizName);
        if (existingIndex !== -1) {
            // Update existing result
            user.quizResults[existingIndex] = quizResult;
        } else {
            // Add new result
            user.quizResults.push(quizResult);
        }

        await user.save();
        console.log('Quiz result saved successfully');

        res.json({ 
            success: true, 
            message: 'Quiz result saved successfully',
            quizResults: user.quizResults 
        });
    } catch (error) {
        console.error('Error saving quiz result:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to save quiz result',
            error: error.message 
        });
    }
});

router.post('/quiz-progress', auth, async (req, res) => {
    try {
        const { quizName, progress } = req.body;
        const user = await User.findById(req.user.id);
        
        console.log(`[DEBUG] User ${user.username} saving quiz progress for ${quizName}`);
        console.log(`[DEBUG] Original progress data:`, progress);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Initialize quizProgress if it doesn't exist
        if (!user.quizProgress) {
            user.quizProgress = new Map();
        }

        // Parse dates if they're strings
        const lastUpdated = progress.lastUpdated ? new Date(progress.lastUpdated) : new Date();

        // Ensure all required fields are present with consistent types
        const updatedProgress = {
            experience: parseInt(progress.experience || 0, 10),
            questionHistory: Array.isArray(progress.questionHistory) ? progress.questionHistory : [],
            questionsAnswered: parseInt(progress.questionsAnswered || progress.questionHistory?.length || 0, 10),
            currentScenario: progress.currentScenario !== undefined ? 
                           parseInt(progress.currentScenario, 10) : 
                           (parseInt(progress.questionsAnswered || progress.questionHistory?.length || 0, 10) % 5),
            status: progress.status || 'in-progress',
            scorePercentage: typeof progress.scorePercentage === 'number' ? progress.scorePercentage : 0,
            lastUpdated: lastUpdated.toISOString() // Store as ISO string for consistency
        };

        if (updatedProgress.questionHistory.length > 0) {
            updatedProgress.scorePercentage = calculateScoreFromHistory(updatedProgress.questionHistory);
        }
        
        console.log(`[DEBUG] Processed progress:`, updatedProgress);

        // Update quiz progress
        user.quizProgress.set(quizName, updatedProgress);
        
        console.log(`[DEBUG] Final quiz progress being saved:`, updatedProgress);

        // Also update corresponding quiz result if it exists
        const existingResultIndex = user.quizResults.findIndex(r => r.quizName === quizName);
        if (existingResultIndex !== -1) {
            // Create a new quiz result object with only the fields we want
            user.quizResults[existingResultIndex] = {
                quizName,
                score: updatedProgress.scorePercentage,
                experience: updatedProgress.experience,
                questionHistory: updatedProgress.questionHistory,
                questionsAnswered: updatedProgress.questionsAnswered,
                currentScenario: updatedProgress.currentScenario,
                status: updatedProgress.status,
                completedAt: lastUpdated.toISOString(),
                updatedAt: lastUpdated.toISOString()
            };
            
            console.log(`[DEBUG] Updated quiz result:`, user.quizResults[existingResultIndex]);
        }

        await user.save();
        
        console.log(`[DEBUG] User saved successfully`);
        
        // Double-check what was actually saved by querying the database again
        const updatedUser = await User.findById(req.user.id);
        const savedProgress = updatedUser.quizProgress.get(quizName);
        console.log(`[DEBUG] Saved progress as verified from database:`, savedProgress);

        res.json({ 
            success: true, 
            data: {
                progress: updatedProgress,
                quizResults: user.quizResults
            }
        });
    } catch (error) {
        console.error('Failed to save progress:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to save progress',
            error: error.message 
        });
    }
});

router.get('/quiz-progress/:quizName', auth, async (req, res) => {
    try {
        const { quizName } = req.params;
        const user = await User.findById(req.user.id);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        console.log(`[DEBUG] Getting quiz progress for ${quizName} for user ${user.username}`);
        console.log(`[DEBUG] User has quizProgress map: ${!!user.quizProgress}`);
        
        const progress = user.quizProgress ? user.quizProgress.get(quizName) : null;
        console.log(`[DEBUG] Raw progress from database:`, progress);
        
        const history = Array.isArray(progress?.questionHistory) ? progress.questionHistory : [];
        const computedScore = history.length > 0
            ? calculateScoreFromHistory(history)
            : (typeof progress?.scorePercentage === 'number' ? progress.scorePercentage : 0);

        // If no progress exists, return a default structure
        const responseData = progress ? {
            // Ensure consistent types and data structure with POST route
            experience: parseInt(progress.experience || 0, 10),
            questionHistory: history,
            questionsAnswered: parseInt(progress.questionsAnswered || progress.questionHistory?.length || 0, 10),
            currentScenario: parseInt(progress.currentScenario || 0, 10),
            status: progress.status || 'not-started',
            scorePercentage: computedScore,
            lastUpdated: progress.lastUpdated || new Date().toISOString()
        } : {
            experience: 0,
            questionHistory: [],
            questionsAnswered: 0,
            currentScenario: 0,
            status: 'not-started',
            scorePercentage: 0,
            lastUpdated: new Date().toISOString()
        };
        
        console.log(`[DEBUG] Returning response data:`, responseData);

        res.json({ success: true, data: responseData });
    } catch (error) {
        console.error('Failed to get progress:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to get progress',
            error: error.message 
        });
    }
});

// Verify token endpoint
router.get('/verify-token', auth, async (req, res) => {
    try {
        console.log('Token verification request received');
        // If we get here, the token is valid (auth middleware already verified it)
        const user = await User.findById(req.user.id);
        console.log('User lookup result:', { found: !!user, userId: req.user.id });
        
        if (!user) {
            console.log('User not found for token');
            return res.status(404).json({ 
                success: false, 
                valid: false,
                message: 'User not found' 
            });
        }

        console.log('Token verified successfully for user:', user.username);
        res.json({ 
            success: true, 
            valid: true,
            username: user.username
        });
    } catch (error) {
        console.error('Token verification error:', error);
        res.status(401).json({ 
            success: false, 
            valid: false,
            message: 'Token verification failed',
            error: process.env.NODE_ENV === 'production' ? undefined : error.message
        });
    }
});

// Refresh token endpoint
router.post('/refresh-token', async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) {
            return res.status(400).json({ 
                success: false, 
                message: 'No refresh token provided' 
            });
        }

        // Verify refresh token
        const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
        const user = await User.findById(decoded.id);

        if (!user) {
            return res.status(404).json({ 
                success: false, 
                message: 'User not found' 
            });
        }

        // Create new access token
        const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
        
        res.json({ 
            success: true, 
            token,
            username: user.username
        });
    } catch (error) {
        console.error('Token refresh error:', error);
        res.status(401).json({ 
            success: false, 
            message: 'Invalid refresh token' 
        });
    }
});

// Sync endpoint for offline data
router.post('/sync', auth, async (req, res) => {
    try {
        const { username, quizResults, timestamp } = req.body;
        const user = await User.findById(req.user.id);

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Only update if the sync data is newer than existing data
        const syncTime = new Date(timestamp);
        
        quizResults.forEach(newResult => {
            const existingIndex = user.quizResults.findIndex(r => r.quizName === newResult.quizName);
            
            if (existingIndex === -1) {
                // New quiz result
                user.quizResults.push(newResult);
            } else {
                // Compare timestamps if existing result has one
                const existingResult = user.quizResults[existingIndex];
                const existingTime = existingResult.completedAt ? new Date(existingResult.completedAt) : new Date(0);
                
                if (syncTime > existingTime) {
                    user.quizResults[existingIndex] = newResult;
                }
            }
        });

        await user.save();
        res.json({ success: true, data: user.quizResults });
    } catch (error) {
        console.error('Sync error:', error);
        res.status(500).json({ success: false, message: 'Failed to sync data' });
    }
});

// Update quiz scores
router.post('/quiz-scores', auth, async (req, res) => {
    try {
        const { quizName, score } = req.body;
        const user = await User.findById(req.user.id);
        
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Find and update or add new quiz result
        const existingIndex = user.quizResults.findIndex(r => r.quizName === quizName);
        if (existingIndex !== -1) {
            // Only update if new score is higher
            if (score > user.quizResults[existingIndex].score) {
                user.quizResults[existingIndex].score = score;
                user.quizResults[existingIndex].updatedAt = new Date();
            }
        } else {
            user.quizResults.push({
                quizName,
                score,
                completedAt: new Date()
            });
        }

        await user.save();
        res.json({ 
            success: true, 
            message: 'Quiz score updated successfully',
            data: user.quizResults 
        });
    } catch (error) {
        console.error('Error updating quiz score:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to update quiz score',
            error: error.message 
        });
    }
});

// User data for authenticated user
router.get('/data', auth, async (req, res) => {
    try {
        const includeQuizDetails = req.query.includeQuizDetails === 'true';
        console.log(`Fetching user data with includeQuizDetails=${includeQuizDetails}`);
        
        // Use select to control which fields are returned
        const selectFields = includeQuizDetails 
            ? 'username userType allowedQuizzes hiddenQuizzes quizResults quizProgress'
            : 'username userType allowedQuizzes hiddenQuizzes';
            
        const user = await User.findById(req.user.id).select(selectFields);
        
        if (!user) {
            return res.status(404).json({ 
                success: false, 
                message: 'User not found' 
            });
        }
        
        // Create the response object
        const responseData = {
            username: user.username,
            userType: user.userType || 'regular',
            allowedQuizzes: user.allowedQuizzes || [],
            hiddenQuizzes: user.hiddenQuizzes || []
        };

        try {
            responseData.quizCatalog = await getOrCreateCatalog(Setting);
        } catch (catalogError) {
            console.error('Failed to attach quiz catalog to user data:', catalogError);
            responseData.quizCatalog = null;
        }
        
        // Only include detailed quiz data when requested
        if (includeQuizDetails) {
            responseData.quizResults = user.quizResults || [];
            responseData.quizProgress = user.quizProgress || {};
            console.log(`Returning complete quiz data for user ${user.username}`);
        } else {
            console.log(`Returning basic user data for user ${user.username}`);
        }
        
        res.json({ 
            success: true, 
            data: responseData
        });
    } catch (error) {
        console.error('Error getting user data:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Error retrieving user data',
            error: error.message 
        });
    }
});

// Get quiz timer settings for users
router.get('/settings/quiz-timer', auth, async (req, res) => {
    try {
        // Retrieve timer settings from database
        const timerSetting = await Setting.findOne({ key: 'quizTimerSettings' });
        
        // Default settings if not found
        const defaultSettings = {
            defaultSeconds: 60,
            quizTimers: {},
            updatedAt: new Date()
        };
        
        // Use stored settings or defaults
        const settings = timerSetting ? timerSetting.value : defaultSettings;
        
        return res.json({
            success: true,
            data: {
                defaultSeconds: settings.defaultSeconds,
                quizTimers: settings.quizTimers || {},
                updatedAt: timerSetting ? timerSetting.updatedAt : new Date()
            }
        });
    } catch (error) {
        console.error('Error retrieving quiz timer settings:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve quiz timer settings'
        });
    }
});

// Get quiz pass settings for users
router.get('/settings/quiz-pass', auth, async (req, res) => {
    try {
        const passSetting = await Setting.findOne({ key: 'quizPassSettings' });

        const defaultSettings = {
            defaultPercentage: 70,
            quizPercentages: {},
            updatedAt: new Date()
        };

        const settings = passSetting ? passSetting.value : defaultSettings;

        return res.json({
            success: true,
            data: {
                defaultPercentage: typeof settings.defaultPercentage === 'number'
                    ? settings.defaultPercentage
                    : 70,
                quizPercentages: settings.quizPercentages || {},
                updatedAt: passSetting ? passSetting.updatedAt : new Date()
            }
        });
    } catch (error) {
        console.error('Error retrieving quiz pass settings:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve quiz pass settings'
        });
    }
});

// Get guide settings for a specific quiz
router.get('/guide-settings/:quizName', auth, async (req, res) => {
    try {
        const { quizName } = req.params;
        
        // Get guide settings from database
        const settings = await Setting.findOne({ key: 'guideSettings' });
        
        // If no settings exist or no settings for this quiz, return null
        if (!settings || !settings.value || !settings.value[quizName]) {
            return res.json({
                success: true,
                data: null
            });
        }
        
        return res.json({
            success: true,
            data: settings.value[quizName]
        });
    } catch (error) {
        console.error('Error retrieving guide settings:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve guide settings'
        });
    }
});

// Get quiz catalog (category layout and quiz assignment)
router.get('/settings/quiz-catalog', auth, async (req, res) => {
    try {
        const catalog = await getOrCreateCatalog(Setting);
        return res.json({
            success: true,
            data: JSON.parse(JSON.stringify(catalog))
        });
    } catch (error) {
        console.error('Error retrieving quiz catalog:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve quiz catalog'
        });
    }
});

module.exports = router;