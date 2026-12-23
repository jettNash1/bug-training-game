import { QuizUser } from './QuizUser.js';
import { APIService } from './api-service.js';
import { QuizProgressService } from './services/QuizProgressService.js';
import { QUIZ_CATEGORIES } from './quiz-list.js';

const TIMEOUT_OUTCOME = 'You ran out of time. This question is marked as incorrect.';
const SUCCESS_OUTCOME_PATTERN = /^(Perfect|Excellent|Correct)!/i;

export class BaseQuiz {
    constructor(config) {
        this.config = config;
        this.totalQuestions = config.totalQuestions || 15;
        // Pass threshold is centrally configured by admin settings (default 70).
        // Per-quiz hardcoded config values are intentionally ignored.
        this.passPercentage = 70;
        this.settingsReady = null;
        // Many quiz implementations pass `maxXP` in their config; without this,
        // score calculation divides by `undefined`, producing `NaN%` at the end.
        this.maxXP = (typeof config.maxXP === 'number' && Number.isFinite(config.maxXP)) ? config.maxXP : 300;
        this.gameScreen = document.getElementById('game-screen');
        this.outcomeScreen = document.getElementById('outcome-screen');
        this.isLoading = false;
        this.questionTimer = null;
        this.apiService = new APIService();
        
        // Debouncing for submit button
        this.lastSubmitTime = 0;
        this.SUBMIT_COOLDOWN = 500; // 500ms cooldown between submissions
        
        // Show loading overlay immediately
        this.showLoadingOverlay();
        
        // Initialize QuizProgressService - use global instance if available
        this.quizProgressService = window.quizProgressService || new QuizProgressService();
        
        this.guideUrl = null;
        this.showGuideButton = false;
        
        // Track randomized scenarios
        this.randomizedScenarios = {};
        this.maxScenariosPerLevel = 5;
        
        // Remove level thresholds since we're not using them anymore
        this.levelThresholds = {
            basic: { minXP: 0 },
            intermediate: { minXP: 0 },
            advanced: { minXP: 0 }
        };
        
        // Attempt to get quiz name from config, URL, or data attributes
        this.quizName = config.quizName || this.detectQuizNameFromPage();
        
        // Hardcoded fallback for specific quizzes based on the URL
        if (!this.quizName) {
            const path = window.location.pathname.toLowerCase();
            if (path.includes('communication')) {
                this.quizName = 'communication';
                console.log('[Quiz] Forcing quiz name to communication based on URL path');
            } else if (path.includes('cms')) {
                this.quizName = 'cms';
                console.log('[Quiz] Forcing quiz name to cms based on URL path');
            } else if (path.includes('team-portal')) {
                this.quizName = 'team-portal';
                console.log('[Quiz] Forcing quiz name to team-portal based on URL path');
            }
        }
        
        console.log('[Quiz] Detected quiz name:', this.quizName);
        
        // Initialize quiz configuration with defaults
        this.quizConfiguration = {
            showEndResults: true,
            showQuestionFeedback: true
        };
        
        // Create a global reference immediately for debugging
        window.quizHelper = this;
        
        // Initialize timer with default value - will be properly loaded in initializeSettings()
        this.timePerQuestion = 30; // Default value (matches admin defaults)
                            this.timerDisabled = false;
        
        this.remainingTime = null;
        this.questionStartTime = null; // Track when each question starts
        
        // Load timer settings from API immediately to update the default if needed
        this.initializeTimerSettings();
        
        // For guide settings, we'll wait until the quiz starts
        // or load them after a short delay to ensure quiz name is set
        if (this.quizName) {
            this.initializeGuideSettings();
        } else {
            // Delay guide initialization to allow derived classes to set quizName
            setTimeout(() => {
                if (!this.quizName) {
                    this.quizName = this.detectQuizNameFromPage();
                    console.log('[Quiz] Delayed detection of quiz name:', this.quizName);
                }
                if (this.quizName) {
                    this.initializeGuideSettings();
                }
            }, 500);
        }
    }

    // Show the loading overlay
    showLoadingOverlay() {
        const overlay = document.getElementById('quizLoadingOverlay');
        if (overlay) {
            overlay.style.display = 'flex';
            overlay.style.visibility = 'visible';
        }
        
        // Hide the body content
        document.body.classList.remove('quiz-initialized');
    }

    // Hide the loading overlay and show quiz content
    hideLoadingOverlay() {
        const overlay = document.getElementById('quizLoadingOverlay');
        if (overlay) {
            // Add fade-out animation
            overlay.style.transition = 'opacity 0.3s ease-out';
            overlay.style.opacity = '0';
            setTimeout(() => {
                overlay.style.display = 'none';
            }, 300);
        }
        
        // Show the body content
        document.body.classList.add('quiz-initialized');
    }

    // Helper method to detect quiz name from URL or document
    detectQuizNameFromPage() {
        try {
            // Try to get from URL first
            const urlParams = new URLSearchParams(window.location.search);
            const quizParam = urlParams.get('quiz') || urlParams.get('quizName');
            if (quizParam) {
                console.log(`[Guide] Found quiz name in URL: ${quizParam}`);
                return quizParam.toLowerCase();
            }
            
            // Try to get from path
            const path = window.location.pathname;
            const pathMatch = path.match(/\/([^\/]+)-quiz\.html$/);
            if (pathMatch && pathMatch[1]) {
                console.log(`[Guide] Extracted quiz name from path: ${pathMatch[1]}`);
                return pathMatch[1].toLowerCase();
            }
            
            // Look for common quiz names in the path
            if (path.includes('communication')) {
                console.log('[Guide] Detected communication quiz from path');
                return 'communication';
            } else if (path.includes('cms')) {
                console.log('[Guide] Detected CMS quiz from path');
                return 'cms';
            } else if (path.includes('team-portal')) {
                console.log('[Guide] Detected team portal quiz from path');
                return 'team-portal';
            }
            
            // Try to get from page elements
            const quizTitle = document.querySelector('h1, .quiz-title');
            if (quizTitle && quizTitle.textContent) {
                // Convert title to likely quiz name: "Communication Quiz" -> "communication"
                const titleText = quizTitle.textContent.replace(/\s+quiz$/i, '').trim().toLowerCase();
                console.log(`[Guide] Extracted quiz name from title: ${titleText}`);
                return titleText;
            }
            
            // Try to get from data attribute
            const quizContainer = document.querySelector('[data-quiz-name], [data-quiz-id], [data-quiz]');
            if (quizContainer) {
                const dataName = (quizContainer.dataset.quizName || 
                        quizContainer.dataset.quizId || 
                        quizContainer.dataset.quiz || '').toLowerCase();
                console.log(`[Guide] Found quiz name in data attribute: ${dataName}`);
                return dataName;
            }
            
            // Last resort: try to detect from page title
            if (document.title && document.title.includes('Quiz')) {
                const titleName = document.title.replace(/\s+quiz$/i, '').trim().toLowerCase();
                console.log(`[Guide] Extracted quiz name from document title: ${titleName}`);
                return titleName;
            }
            
            return null;
        } catch (e) {
            console.error('[Quiz] Error detecting quiz name:', e);
            return null;
        }
    }

    /**
     * Initializes the timer settings for the quiz by fetching from localStorage or API
     * Ensures the correct timer value is used for the current quiz
     * @returns {Promise} Resolves when timer settings are initialized
     */
    async initializeTimerSettings() {
        try {
            console.log('[Quiz] Initializing timer settings for:', this.quizName);
            
            // Try to get timer settings from localStorage first (faster)
            try {
                const cachedSettings = localStorage.getItem('quizTimerSettings');
                if (cachedSettings) {
                    const timerSettings = JSON.parse(cachedSettings);
                    console.log('[Quiz] Found timer settings in localStorage:', timerSettings);
                    
                    // Verify we have valid settings
                    if (timerSettings && typeof timerSettings === 'object') {
                        // PRIORITY: First check for quiz-specific timer settings
                        if (this.quizName && timerSettings.quizTimers && 
                            timerSettings.quizTimers[this.quizName] !== undefined) {
                            this.timePerQuestion = timerSettings.quizTimers[this.quizName];
                            console.log(`[Quiz] Using quiz-specific timer: ${this.timePerQuestion}s for ${this.quizName}`);
                            this.timerDisabled = (this.timePerQuestion === 0);
                        } 
                        // FALLBACK: Only use default if no quiz-specific setting exists
                        else if (timerSettings.defaultSeconds !== undefined) {
                            this.timePerQuestion = timerSettings.defaultSeconds;
                            console.log(`[Quiz] Using default timer: ${this.timePerQuestion}s for ${this.quizName}`);
                            this.timerDisabled = (this.timePerQuestion === 0);
                        }
                    }
                } else {
                    // Fall back to older storage keys
                    const quizTimerValue = localStorage.getItem('quizTimerValue');
                    if (quizTimerValue !== null) {
                        const defaultSeconds = parseInt(quizTimerValue, 10);
                        if (!isNaN(defaultSeconds)) {
                            this.timePerQuestion = defaultSeconds;
                            console.log(`[Quiz] Using legacy timer value: ${this.timePerQuestion}s`);
                            this.timerDisabled = (this.timePerQuestion === 0);
                        }
                    }
                }
            } catch (cacheError) {
                console.warn('[Quiz] Error reading timer settings from localStorage:', cacheError);
            }
            
            // Always fetch from API to ensure fresh values or update cache
            try {
                console.log('[Quiz] Fetching fresh timer settings from API');
                // Use APIService instead of direct fetch
                const timerSettingsResponse = await this.apiService.getQuizTimerSettings();
                
                if (timerSettingsResponse.success && timerSettingsResponse.data) {
                    const freshSettings = timerSettingsResponse.data;
                    
                    // Cache the fresh settings
                    localStorage.setItem('quizTimerSettings', JSON.stringify(freshSettings));
                    console.log('[Quiz] Updated localStorage with fresh timer settings');
                    
                    // PRIORITY: First check for quiz-specific timer settings from API
                    if (this.quizName && freshSettings.quizTimers && 
                        freshSettings.quizTimers[this.quizName] !== undefined) {
                        this.timePerQuestion = freshSettings.quizTimers[this.quizName];
                        console.log(`[Quiz] Updated from API: Using quiz-specific timer: ${this.timePerQuestion}s`);
                        this.timerDisabled = (this.timePerQuestion === 0);
                    } 
                    // FALLBACK: Only use default if no quiz-specific setting exists
                    else if (freshSettings.defaultSeconds !== undefined) {
                        this.timePerQuestion = freshSettings.defaultSeconds;
                        console.log(`[Quiz] Updated from API: Using default timer: ${this.timePerQuestion}s`);
                        this.timerDisabled = (this.timePerQuestion === 0);
                    }
                    
                    // If timer is already running, update it with new values
                    if (this.remainingTime !== null && this.questionTimer) {
                        console.log(`[Quiz] Updating active timer with new settings: ${this.timePerQuestion}s`);
                        // Only reset timer if question just started (within 2 seconds)
                        const questionElapsed = (Date.now() - (this.questionStartTime || 0)) / 1000;
                        if (questionElapsed < 2) {
                            this.remainingTime = this.timePerQuestion;
                            this.updateTimerDisplay();
                        }
                    }
                } else {
                    console.warn(`[Quiz] API timer settings request failed or returned no data`);
                }
            } catch (apiError) {
                console.warn('[Quiz] Failed to fetch timer settings from API, using cached values', apiError);
            }
            
            // Log final timer value
            console.log(`[Quiz] Final timer value for ${this.quizName}: ${this.timePerQuestion}s`);
            return this.timePerQuestion;
        } catch (error) {
            console.error('[Quiz] Error initializing timer settings:', error);
            // Fallback to reasonable default if something goes wrong (consistent with admin defaults)
            if (this.timePerQuestion === undefined || this.timePerQuestion === null) {
            this.timePerQuestion = 30;
            this.timerDisabled = false;
            }
            return this.timePerQuestion;
        }
    }

    async initializeGuideSettings() {
        console.log(`[Guide] Initializing guide settings for quiz: ${this.quizName}`);
        
        if (!this.quizName) {
            console.error('[Guide] Quiz name not set, cannot initialize guide settings');
            return;
        }
        
        try {
            if (!this.apiService) {
                console.error('[Guide] API service not available');
                return;
            }
            
            // Disable guide button functionality in quiz pages - only show on index page
            this.showGuideButton = false;
            this.guideUrl = null;
            this.updateGuideButton(); // Remove any existing guide button
            
            console.log('[Guide] Guide buttons disabled in quiz pages, they will only appear on the index page');
            
            // We still fetch the guide settings for debugging purposes, but don't display the button
            let response = null;
            try {
                response = await this.apiService.fetchGuideSettings(this.quizName);
                console.log(`[Guide] Guide settings response (for reference only):`, response);
            } catch (error) {
                console.error('[Guide] Error fetching guide settings:', error);
            }
        } catch (error) {
            console.error(`[Guide] Error loading guide settings:`, error);
            this.guideUrl = null;
            this.showGuideButton = false;
        }
    }

    updateGuideButton() {
        // Remove existing guide button if any
        const existingButton = document.getElementById('guide-button-container');
        if (existingButton) {
            existingButton.remove();
        }

        console.log(`[Guide] updateGuideButton called - showGuideButton: ${this.showGuideButton}, guideUrl: ${this.guideUrl}`);

        // If guide is enabled and URL is set, show the button
        if (this.showGuideButton && this.guideUrl) {
            console.log(`[Guide] Creating guide button for URL: ${this.guideUrl}`);
            
            // Create button element
            const guideButton = document.createElement('button');
            guideButton.id = 'guide-button';
            guideButton.className = 'guide-button';
            guideButton.innerHTML = 'Guide';
            guideButton.setAttribute('aria-label', 'Open quiz guide');
            guideButton.onclick = () => window.open(this.guideUrl, '_blank');
            
            // Apply common styles regardless of whether Back button exists
            guideButton.style.display = 'inline-block';
            guideButton.style.padding = '10px 20px';
            guideButton.style.fontSize = '16px';
            guideButton.style.fontWeight = '400';
            guideButton.style.borderRadius = '4px';
            guideButton.style.border = 'none';
            guideButton.style.backgroundColor = '#4e73df';
            guideButton.style.color = 'white';
            guideButton.style.cursor = 'pointer';
            guideButton.style.textAlign = 'center';
            guideButton.style.boxShadow = '0 2px 5px rgba(0,0,0,0.15)';
            guideButton.style.transition = 'all 0.2s ease';
            guideButton.style.minWidth = '100px';
            
            // Add hover effect
            guideButton.onmouseover = () => {
                guideButton.style.backgroundColor = '#3867d6';
                guideButton.style.boxShadow = '0 4px 8px rgba(0,0,0,0.2)';
            };
            guideButton.onmouseout = () => {
                guideButton.style.backgroundColor = '#4e73df';
                guideButton.style.boxShadow = '0 2px 5px rgba(0,0,0,0.15)';
            };
            
            // Create container for the button
            const buttonContainer = document.createElement('div');
            buttonContainer.id = 'guide-button-container';
            buttonContainer.className = 'guide-button-container';
            buttonContainer.style.marginTop = '0'; // Reduced spacing
            buttonContainer.style.marginBottom = '10px';
            buttonContainer.appendChild(guideButton);
            
            // Find the "Back to Hub" button to position the guide button beneath it
            const backToHubButton = document.querySelector('a[href="/"], a[href="/index.html"], a[href="index.html"], a[href="./"], button[aria-label="Back to Hub"]');
            
            // If we couldn't find it by normal selectors, try to find by text content
            let foundBackButton = backToHubButton;
            if (!foundBackButton) {
                // Look for elements containing "Back to Hub" text
                const allButtons = document.querySelectorAll('a, button');
                for (const button of allButtons) {
                    if (button.textContent && button.textContent.trim().includes('Back to Hub')) {
                        foundBackButton = button;
                        console.log('[Guide] Found Back to Hub button by text content');
                        break;
                    }
                }
            }
            
            if (foundBackButton) {
                console.log('[Guide] Found Back to Hub button, positioning guide button below it');
                
                // Check if the Back to Hub button is inside a container
                const backButtonParent = foundBackButton.parentElement;
                
                // Get the computed style of the back button to match exactly
                const backButtonStyle = window.getComputedStyle(foundBackButton);
                
                // Apply exact same width to guide button
                guideButton.style.width = backButtonStyle.width;
                guideButton.style.minWidth = backButtonStyle.minWidth;
                guideButton.style.maxWidth = backButtonStyle.maxWidth;
                
                // Create a wrapper if it doesn't exist, to style both buttons consistently
                let buttonWrapper = document.getElementById('nav-buttons-wrapper');
                if (!buttonWrapper) {
                    buttonWrapper = document.createElement('div');
                    buttonWrapper.id = 'nav-buttons-wrapper';
                    buttonWrapper.style.display = 'flex';
                    buttonWrapper.style.flexDirection = 'column';
                    buttonWrapper.style.gap = '5px';
                    buttonWrapper.style.margin = '0';
                    buttonWrapper.style.padding = '0';
                    
                    // Replace the Back to Hub button with our wrapper
                    foundBackButton.parentNode.insertBefore(buttonWrapper, foundBackButton);
                    buttonWrapper.appendChild(foundBackButton);
                }
                
                // Add the guide button to the wrapper
                buttonWrapper.appendChild(buttonContainer);
                console.log('[Guide] Guide button positioned in nav wrapper with Back to Hub button');
                return; // Exit early as we've found our preferred position
            }
            
            // Fallback positioning approaches if Back to Hub button not found
            let insertionSuccessful = false;
            
            // Try to find the top navigation or header area first
            const navContainer = document.querySelector('nav, header, .navigation, .header, .top-bar');
            if (navContainer) {
                console.log('[Guide] Adding guide button after navigation/header');
                navContainer.insertAdjacentElement('afterend', buttonContainer);
                insertionSuccessful = true;
            }
            
            // Approach 1: Insert before timer container
            const timerContainer = document.getElementById('timer-container');
            if (!insertionSuccessful && timerContainer && timerContainer.parentNode) {
                console.log('[Guide] Adding guide button before timer container');
                timerContainer.parentNode.insertBefore(buttonContainer, timerContainer);
                insertionSuccessful = true;
            }
            
            // Approach 2: Insert at beginning of game screen
            if (!insertionSuccessful) {
                const gameScreen = document.getElementById('game-screen');
                if (gameScreen) {
                    console.log('[Guide] Adding guide button to beginning of game screen');
                    gameScreen.insertBefore(buttonContainer, gameScreen.firstChild);
                    insertionSuccessful = true;
                }
            }
            
            // Approach 3: Last resort - add to body
            if (!insertionSuccessful) {
                console.log('[Guide] Adding guide button to document body as last resort');
                document.body.insertBefore(buttonContainer, document.body.firstChild);
            }
            
            console.log('[Guide] Guide button added successfully');
            
            // Store a reference for debugging
            window.guideButton = guideButton;
            window.quizHelper = this;
        } else {
            console.log('[Guide] Guide button not shown: showGuideButton =', this.showGuideButton, 'guideUrl =', this.guideUrl);
        }
    }

    showError(message) {
        const errorDiv = document.createElement('div');
        errorDiv.className = 'error-notification';
        errorDiv.setAttribute('role', 'alert');
        errorDiv.textContent = message;
        document.body.appendChild(errorDiv);
        setTimeout(() => errorDiv.remove(), 5000);
    }

    /**
     * Shows a non-blocking toast notification
     * @param {string} message - The message to display
     * @param {string} type - The type of toast: 'info', 'success', 'error', or 'warning'
     */
    showToast(message, type = 'warning') {
        // Create toast container if it doesn't exist
        let toastContainer = document.querySelector('.toast-container');
        if (!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.className = 'toast-container';
            document.body.appendChild(toastContainer);
        }

        // Create toast element
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.setAttribute('role', 'alert');
        toast.setAttribute('aria-live', 'assertive');
        
        // Set icon based on type
        let icon = 'info-circle';
        if (type === 'success') icon = 'check-circle';
        if (type === 'error') icon = 'exclamation-circle';
        if (type === 'warning') icon = 'exclamation-triangle';

        toast.innerHTML = `
            <div class="toast-content">
                <span class="toast-icon">${type === 'warning' ? '⚠️' : type === 'error' ? '❌' : type === 'success' ? '✅' : 'ℹ️'}</span>
                <span class="toast-message">${message}</span>
            </div>
            <button class="toast-close" aria-label="Close notification">&times;</button>
        `;

        // Add to container
        toastContainer.appendChild(toast);

        // Add event listener to close button
        const closeBtn = toast.querySelector('.toast-close');
        closeBtn.addEventListener('click', () => {
            toast.classList.add('hiding');
            setTimeout(() => toast.remove(), 300);
        });

        // Auto remove after 3 seconds (shorter for quiz context)
        setTimeout(() => {
            if (toast.parentNode) {
                toast.classList.add('hiding');
                setTimeout(() => toast.remove(), 300);
            }
        }, 3000);
    }

    shouldEndGame(totalQuestionsAnswered, currentXP) {
        // End game if we've answered all questions
        return totalQuestionsAnswered >= this.totalQuestions;
    }

    // Base quiz methods...
    initializeEventListeners() {
        // Add event listeners for quiz navigation and interaction
        document.querySelectorAll('.quiz-option').forEach(option => {
            option.addEventListener('click', () => this.handleOptionSelect(option));
        });

        document.getElementById('next-button')?.addEventListener('click', () => this.nextQuestion());
        document.getElementById('finish-button')?.addEventListener('click', () => this.finishQuiz());
    }

    /**
     * Check if we should show intro page, then proceed with quiz start
     * This method can be called by individual quiz implementations
     */
    async checkForIntroAndStart(playerData = null) {
        console.log('[BaseQuiz] Checking if intro page should be shown...');
        console.log('[BaseQuiz] this.player exists?', !!this.player);
        console.log('[BaseQuiz] this.player:', JSON.stringify({
            currentScenario: this.player?.currentScenario,
            questionHistoryLength: this.player?.questionHistory?.length,
            experience: this.player?.experience
        }));
        
        // Use provided player data or current player state
        const currentScenario = playerData?.currentScenario ?? this.player?.currentScenario ?? 0;
        const questionHistory = playerData?.questionHistory ?? this.player?.questionHistory ?? [];
        
        console.log('[BaseQuiz] Intro check - currentScenario:', currentScenario, 'questionHistory.length:', questionHistory.length);
        console.log('[BaseQuiz] questionHistory:', JSON.stringify(questionHistory.slice(0, 2))); // Log first 2 items
        
        await this.waitForSettings();

        // Always show the introduction page, but with different button text based on progress
        const hasProgress = questionHistory.length > 0;
        console.log(`[BaseQuiz] hasProgress: ${hasProgress} (questionHistory.length = ${questionHistory.length})`);
        console.log(`[BaseQuiz] Showing introduction page ${hasProgress ? 'with Continue button' : 'with Start button'}`);
        this.showIntroPage(hasProgress);
        
        return true; // Indicates intro was shown
    }

    async startGame() {
        console.log('[Quiz] Starting game, initializing settings...');
        
        this.player.name = localStorage.getItem('username');
        if (!this.player.name) {
            window.location.href = '/login.html';
            return;
        }
        
        try {
            // Initialize settings and event listeners
            await this.initializeSettings();
            this.initializeEventListeners();
            
            // Load previous progress
            const hasProgress = await this.loadProgress();
            console.log('[Quiz] Previous progress loaded:', hasProgress);
            
            if (!hasProgress) {
                // Reset player state if no valid progress exists
                this.player.experience = 0;
                this.player.currentScenario = 0;
                this.player.questionHistory = [];
                this.randomizedScenarios = {};
            }
            
            // Ensure currentScenario is properly set based on progress
            this.player.currentScenario = this.player.questionHistory.length;
            
            console.log('[Quiz] Final player state before display:', 
                       'currentScenario:', this.player.currentScenario,
                       'questionHistory.length:', this.player.questionHistory.length);
            
            // Check if we should show the introduction page
            const introShown = await this.checkForIntroAndStart();
            
            if (!introShown) {
                // Continue with existing progress
                await this.startActualQuiz();
            }
            
            // Hide loading overlay once everything is ready
            this.hideLoadingOverlay();
        } catch (error) {
            console.error('[Quiz] Error in startGame:', error);
            this.showError('Failed to start the quiz. Please refresh the page and try again.');
            // Hide loading overlay even on error
            this.hideLoadingOverlay();
        }
    }

    /**
     * Shows the quiz introduction page with title, description, and start/continue button
     * @param {boolean} hasProgress - Whether the user has existing progress in this quiz
     */
    showIntroPage(hasProgress = false) {
        console.log('[Quiz] Showing introduction page', hasProgress ? 'with existing progress' : 'as new quiz');
        console.log('[Quiz] Player state when showing intro:', {
            currentScenario: this.player?.currentScenario,
            questionHistoryLength: this.player?.questionHistory?.length,
            experience: this.player?.experience
        });
        
        // Clear UI state
        this.clearUIState();
        
        // Get quiz title and description from config
        const quizTitle = this.config.quizTitle || this.formatQuizName(this.quizName);
        const quizDescription = this.config.quizDescription || this.getDefaultDescription();
        
        // Hide all other screens
        this.gameScreen.classList.add('hidden');
        this.outcomeScreen.classList.add('hidden');
        const endScreen = document.getElementById('end-screen');
        if (endScreen) endScreen.classList.add('hidden');
        
        // Create or get intro screen
        let introScreen = document.getElementById('intro-screen');
        if (!introScreen) {
            introScreen = document.createElement('div');
            introScreen.id = 'intro-screen';
            introScreen.className = 'quiz-card intro-screen';
            
            // Insert after quiz header but before game screen
            const quizContainer = document.querySelector('.quiz-container');
            const quizHeader = document.querySelector('.quiz-header');
            quizContainer.insertBefore(introScreen, quizHeader.nextSibling);
        }
        
        // Get the actual question count from player state
        const questionsCompleted = this.player?.questionHistory?.length || 0;
        const quizCompleted = questionsCompleted >= this.totalQuestions;
        const nextQuestionNumber = Math.min(questionsCompleted + 1, this.totalQuestions);
        
        // Determine button text and additional info based on progress
<<<<<<< Updated upstream
        const buttonText = quizCompleted ? 'View Results' : (hasProgress ? 'Continue Quiz' : 'Start Quiz');
        const buttonAriaLabel = quizCompleted
            ? `View results for the ${quizTitle} quiz`
            : (hasProgress ? `Continue the ${quizTitle} quiz from question ${nextQuestionNumber}` : `Start the ${quizTitle} quiz`);
=======
        const buttonText = hasProgress ? 'Continue Quiz' : 'Start Quiz';
        const buttonAriaLabel = quizCompleted
            ? `${quizTitle} quiz is already completed. Contact your PM or an admin user if you need it reset.`
            : (hasProgress ? `Continue the ${quizTitle} quiz from question ${nextQuestionNumber}` : `Start the ${quizTitle} quiz`);
        const completedResetMessage = 'If you need this quiz reset, contact your PM or an admin user.';
>>>>>>> Stashed changes
        
        // Create progress info HTML if there's existing progress
        const progressInfoHTML = hasProgress ? `
            <div class="detail-item progress-highlight">
                <span class="detail-icon">✓</span>
                <span><strong>Progress:</strong> ${questionsCompleted}/${this.totalQuestions} questions completed</span>
            </div>
        ` : '';
        const completedMessageHTML = quizCompleted ? `
            <p class="quiz-completed-reset-message" role="status">${completedResetMessage}</p>
        ` : '';
        
        // Populate intro screen content
        introScreen.innerHTML = `
            <div class="intro-content">
                <div class="intro-header">
                    <div class="quiz-icon-large">
                        <img src="../assets/badges/${this.quizName}.svg" 
                             alt="${quizTitle} icon" 
                             onerror="this.src='../assets/badges/default.svg'">
                    </div>
                    <h1 class="intro-title">${quizTitle}</h1>
                </div>
                <div class="intro-description">
                    <p>${quizDescription}</p>
                </div>
                <div class="intro-details">
                    ${progressInfoHTML}
                    <div class="detail-item">
                        <span class="detail-icon">📝</span>
                        <span>Total Questions: ${this.totalQuestions}</span>
                    </div>
                    <div class="detail-item">
                        <span class="detail-icon">🎯</span>
                        <span>Pass Percentage: ${this.passPercentage}%</span>
                    </div>
                    <div class="detail-item">
                        <span class="detail-icon">⏱️</span>
                        <span>${this.timerDisabled ? 'No time limit' : `${this.timePerQuestion} seconds per question`}</span>
                    </div>
                </div>
                <div class="intro-actions">
                    <button id="start-quiz-btn" class="start-quiz-button ${hasProgress && !quizCompleted ? 'continue-quiz' : ''} ${quizCompleted ? 'completed-quiz' : ''}" tabindex="${quizCompleted ? '-1' : '0'}" aria-label="${buttonAriaLabel}" ${quizCompleted ? 'disabled aria-disabled="true"' : ''}>
                        ${buttonText}
                    </button>
                    ${completedMessageHTML}
                    <a href="../index.html" class="cancel-link" tabindex="0" aria-label="Go back to quiz selection">
                        ← Back to Hub
                    </a>
                </div>
            </div>
        `;
        
        // Keep the header counter and bar in sync with saved progress, including 15/15.
        this.updateHeaderProgress();

        // Show intro screen
        introScreen.classList.remove('hidden');
        
        // Add event listener for start button
        const startButton = document.getElementById('start-quiz-btn');
        if (startButton && !quizCompleted) {
            startButton.addEventListener('click', () => this.handleStartQuizClick());
            startButton.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.handleStartQuizClick();
                }
            });
        }
        
        // Focus on the start button for accessibility
        if (startButton && !quizCompleted) {
            setTimeout(() => startButton.focus(), 100);
        } else if (quizCompleted) {
            const backLink = introScreen.querySelector('.cancel-link');
            if (backLink) {
                setTimeout(() => backLink.focus(), 100);
            }
        }
    }
    
    /**
     * Handles the start quiz button click
     */
    async handleStartQuizClick() {
        console.log('[Quiz] Start quiz button clicked');
        console.log('[Quiz] Player state at button click:', {
            currentScenario: this.player?.currentScenario,
            questionHistoryLength: this.player?.questionHistory?.length,
            experience: this.player?.experience
        });

        const questionsCompleted = this.player?.questionHistory?.length || 0;
        if (questionsCompleted >= this.totalQuestions) {
            console.log('[Quiz] Completed quiz cannot be restarted from the intro page');
            return;
        }
        
        // Hide intro screen
        const introScreen = document.getElementById('intro-screen');
        if (introScreen) {
            introScreen.classList.add('hidden');
        }
        
        // Start the actual quiz
        await this.startActualQuiz();
    }
    
    /**
     * Starts the actual quiz (the original startGame functionality)
     */
    async startActualQuiz() {
        console.log('[Quiz] Starting actual quiz...');
        console.log('[Quiz] Player state before displayScenario:', {
            currentScenario: this.player?.currentScenario,
            questionHistoryLength: this.player?.questionHistory?.length,
            experience: this.player?.experience
        });
        
        try {
            // Clear UI state (but not player data)
            this.clearUIState();
            
            // Display the current scenario
            await this.displayScenario();
        } catch (error) {
            console.error('[Quiz] Error in startActualQuiz:', error);
            this.showError('Failed to start the quiz. Please refresh the page and try again.');
        }
    }
    
    /**
     * Formats quiz name for display (capitalizes and removes dashes)
     */
    formatQuizName(name) {
        if (!name) return 'Quiz';
        
        // Special cases for specific quiz names
        const specialCases = {
            'cms-testing': 'CMS Testing (CRUD)',
            'non-functional': 'Non-Functional Testing',
            'content-copy': 'Content Copy Testing',
            'email-testing': 'Email Testing',
            'automation-interview': 'Automation Interview',
            'functional-interview': 'Functional Interview'
        };
        
        if (specialCases[name.toLowerCase()]) {
            return specialCases[name.toLowerCase()];
        }
        
        return name.split('-')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }
    
    /**
     * Gets default description for quiz based on quiz name
     */
    getDefaultDescription() {
        const descriptions = {
            'communication': 'Develop effective communication skills in testing scenarios and learn best practices for collaborating with team members.',
            'initiative': 'Learn to take initiative in testing scenarios and develop proactive problem-solving skills.',
            'time-management': 'Optimize your testing workflow and learn efficient time management techniques.',
            'tester-mindset': 'Develop critical thinking skills and cultivate the proper mindset for effective testing.',
            'risk-analysis': 'Learn to analyze and identify risks in testing scenarios and project environments.',
            'risk-management': 'Master techniques for managing and mitigating risks in testing scenarios.',
            'non-functional': 'Test non-functional requirements including performance, security, and usability.',
            'test-support': 'Learn to support testing activities and collaborate effectively with development teams.',
            'issue-verification': 'Master the skills needed to verify and validate issues in testing scenarios.',
            'build-verification': 'Learn best practices for verifying builds and conducting build validation testing.',
            'issue-tracking-tools': 'Master the use of issue tracking tools and learn effective ticket management.',
            'reports': 'Learn to create comprehensive and analyze test reports effectively for stakeholder communication.',
            'raising-tickets': 'Master best practices for raising and managing tickets in issue tracking systems.',
            'cms-testing': 'Learn comprehensive CMS testing techniques including CRUD operations and content management.',
            'email-testing': 'Master email functionality testing including templates, delivery, and integration testing.',
            'content-copy': 'Learn effective content copying and validation techniques for testing scenarios.',
            'locale-testing': 'Master localization testing techniques and learn to test applications across different locales.',
            'script-metrics-troubleshooting': 'Learn to analyze script metrics and troubleshoot automation issues effectively.',
            'standard-script-testing': 'Master standard script testing techniques and best practices.',
            'test-types-tricks': 'Learn various test types and discover useful testing tricks and techniques.',
            'automation-interview': 'Review your understanding of automation testing',
            'fully-scripted': 'Master fully scripted testing scenarios and learn detailed test execution.',
            'exploratory': 'Learn exploratory testing techniques and develop skills for testing without predefined scripts.',
            'sanity-smoke': 'Master sanity and smoke testing techniques for efficient build validation.',
            'functional-interview': 'Review your understanding of functional testing',
            'ticket-template': 'Learn best practices for using ticket templates and managing issue documentation.'
        };
        
        return descriptions[this.quizName] || 'Master essential testing skills and improve your QA expertise through practical scenarios.';
    }

    /**
     * Debug method to print all timer-related information
     * Useful for diagnosing timer issues
     */
    debugTimerSettings() {
        console.group('[Quiz Debug] Timer Settings');
        console.log('Quiz Name:', this.quizName);
        console.log('timePerQuestion:', this.timePerQuestion);
        console.log('remainingTime:', this.remainingTime);
        console.log('questionStartTime:', this.questionStartTime);
        console.log('Active Timer:', this.questionTimer !== null);
        
        // Log localStorage values
        try {
            const quizTimerSettings = localStorage.getItem('quizTimerSettings');
            const parsedSettings = quizTimerSettings ? JSON.parse(quizTimerSettings) : null;
            console.log('localStorage quizTimerSettings:', parsedSettings);
            
            console.log('localStorage quizTimerValue:', localStorage.getItem('quizTimerValue'));
            console.log('localStorage perQuizTimerSettings:', localStorage.getItem('perQuizTimerSettings'));
        } catch (e) {
            console.error('Error parsing localStorage timer settings:', e);
        }
        console.groupEnd();
        
        return {
            quizName: this.quizName,
            timePerQuestion: this.timePerQuestion,
            remainingTime: this.remainingTime,
            activeTimer: this.questionTimer !== null
        };
    }

    initializeTimer() {
        if (this.timePerQuestion <= 0) return;

        this.timeLeft = this.timePerQuestion;
        this.questionStartTime = Date.now();

        if (this.questionTimer) {
            clearInterval(this.questionTimer);
        }

        const timerElement = document.getElementById('timer');
        if (timerElement) {
            timerElement.textContent = this.timeLeft;
        }

        this.questionTimer = setInterval(() => {
            this.timeLeft--;
            
            if (timerElement) {
                timerElement.textContent = this.timeLeft;
            }

            if (this.timeLeft <= 0) {
                clearInterval(this.questionTimer);
                this.handleTimeout();
            }
        }, 1000);
    }

    updateTimerDisplay() {
        // If timer is disabled, don't update display
        if (this.timePerQuestion === 0) {
            return;
        }
        
        const timerDisplay = document.getElementById('timer-display');
        if (!timerDisplay) return;
        
        // Display the remaining time in seconds
        timerDisplay.textContent = `${this.remainingTime}`;
        
        // Add warning class when time is running low (less than 5 seconds)
        const timerContainer = document.getElementById('timer-container');
        if (timerContainer) {
            if (this.remainingTime <= 5) {
                timerContainer.classList.add('timer-warning');
            } else {
                timerContainer.classList.remove('timer-warning');
            }
        }
    }

    /**
     * Clears the active question timer, if any
     */
    clearTimer() {
        if (this.questionTimer) {
            clearInterval(this.questionTimer);
            this.questionTimer = null;
            console.log('[Quiz] Timer cleared');
        }
    }

    async handleTimeout() {
        console.log('[BaseQuiz] Question timed out');
        this.logQuestionTimeout();
        this.nextScenario();
    }

    /**
     * Randomly selects scenarios for each level based on maximum per level
     * @param {string} level - The difficulty level (basic, intermediate, advanced)
     * @param {Array} availableScenarios - Array of all scenarios for this level
     * @returns {Array} - Array of randomly selected scenarios
     */
    getRandomizedScenarios(level, availableScenarios) {
        if (!this.quizName) {
            console.error('[Quiz] Quiz name not set, randomization may not be isolated between quizzes');
            // Try to detect quiz name
            this.quizName = this.detectQuizNameFromPage();
        }
        
        // Create a qualified level key that includes the quiz name to isolate scenarios between quizzes
        const quizLevelKey = `${this.quizName}_${level}`;
        
        // First check if we already have randomized scenarios for this level
        if (this.randomizedScenarios[quizLevelKey] && this.randomizedScenarios[quizLevelKey].length > 0) {
            console.log(`[Quiz] Using existing randomized scenarios for ${this.quizName} - ${level}: ${this.randomizedScenarios[quizLevelKey].length} scenarios`);
            return this.randomizedScenarios[quizLevelKey];
        }

        console.log(`[Quiz] Randomizing scenarios for ${this.quizName} - ${level}: ${availableScenarios?.length || 0} available scenarios`);
        
        // Handle case where available scenarios are undefined or empty
        if (!availableScenarios || availableScenarios.length === 0) {
            console.error(`[Quiz] No available scenarios for ${this.quizName} - ${level}`);
            this.randomizedScenarios[quizLevelKey] = [];
            return [];
        }
        
        // If we have fewer scenarios than max, use all of them
        if (availableScenarios.length <= this.maxScenariosPerLevel) {
            console.log(`[Quiz] Using all available scenarios for ${this.quizName} - ${level}: ${availableScenarios.length} scenarios`);
            this.randomizedScenarios[quizLevelKey] = [...availableScenarios];
            return this.randomizedScenarios[quizLevelKey];
        }
        
        // Create a copy of the available scenarios to avoid modifying the original
        const scenarios = [...availableScenarios];
        const selected = [];
        
        // Select random scenarios up to the maximum
        for (let i = 0; i < this.maxScenariosPerLevel; i++) {
            if (scenarios.length === 0) break;
            
            // Get a random index
            const randomIndex = Math.floor(Math.random() * scenarios.length);
            
            // Add the scenario to selected and remove it from available
            selected.push(scenarios[randomIndex]);
            scenarios.splice(randomIndex, 1);
        }
        
        // Store the selected scenarios
        this.randomizedScenarios[quizLevelKey] = selected;
        console.log(`[Quiz] Randomized ${selected.length} scenarios for ${this.quizName} - ${level}`);
        
        return selected;
    }

    /**
     * Gets current scenarios based on player progress and difficulty
     * @returns {Array} - Array of scenarios for the current level
     */
    getCurrentScenarios() {
        if (!this.player) {
            console.error('[Quiz] Player object not initialized');
            return [];
        }
        
        const totalAnswered = this.player.questionHistory.length;
        
        // Progress through levels based on question count
        let levelScenarios;
        let level;
        
        if (totalAnswered >= 10) {
            level = 'advanced';
            levelScenarios = this.advancedScenarios || [];
        } else if (totalAnswered >= 5) {
            level = 'intermediate';
            levelScenarios = this.intermediateScenarios || [];
        } else {
            level = 'basic';
            levelScenarios = this.basicScenarios || [];
        }
        
        // Get randomized scenarios for this level with quiz-specific key
        return this.getRandomizedScenarios(level, levelScenarios);
    }

    /**
     * Optimizes the quiz progress data to reduce its size
     * @param {Object} progressData - The original progress data
     * @returns {Object} - The optimized progress data with reduced size
     */
    optimizeProgressData(progressData) {
        try {
            // Create a deep copy to avoid modifying the original object
            const optimized = JSON.parse(JSON.stringify(progressData));
            // Only keep as many questionHistory entries as questions answered
            if (optimized.questionHistory && Array.isArray(optimized.questionHistory)) {
                optimized.questionHistory = optimized.questionHistory.slice(0, optimized.questionsAnswered);
                optimized.questionHistory = optimized.questionHistory.map(item => {
                    // Extract only essential scenario data
                    const scenarioData = item.scenario ? {
                        id: item.scenario.id,
                        level: item.scenario.level,
                        title: item.scenario.title
                    } : (item.scenarioId ? { id: item.scenarioId } : { id: 0 });
                    // Extract only essential answer data
                    const answerData = item.selectedAnswer ? {
                        text: item.selectedAnswer.text ? item.selectedAnswer.text.substring(0, 50) : 'Answer',
                        experience: item.selectedAnswer.experience || 0,
                        isCorrect: this.isHistoryItemCorrect(item),
                        outcome: item.selectedAnswer.outcome ? item.selectedAnswer.outcome.substring(0, 100) : ''
                    } : { experience: 0, isCorrect: false };
                    // Return a slim record with only the essential data
                    return {
                        scenarioId: scenarioData.id,
                        scenarioTitle: scenarioData.title,
                        scenarioLevel: scenarioData.level,
                        selectedAnswer: answerData,
                        timestamp: item.timestamp || item.timeSpent || new Date().toISOString(),
                        isCorrect: answerData.isCorrect,
                        timeSpent: item.timeSpent,
                        timedOut: item.timedOut || false
                    };
                });
            }
            // Save randomized scenarios to preserve state across sessions
            if (this.randomizedScenarios) {
                const optimizedScenarios = {};
                Object.keys(this.randomizedScenarios).forEach(level => {
                    if (Array.isArray(this.randomizedScenarios[level])) {
                        optimizedScenarios[level] = this.randomizedScenarios[level].map(s =>
                            typeof s === 'object' ? s.id : s
                        );
                    }
                });
                optimized.randomizedScenarios = optimizedScenarios;
            }
            console.log(`[Quiz] Optimized progress data: ${JSON.stringify(optimized).length} bytes`);
            return optimized;
        } catch (error) {
            console.error('[Quiz] Error optimizing progress data:', error);
            // Return original data if optimization fails
            return progressData;
        }
    }

    /**
     * Loads quiz progress from the most reliable source.
     * This method uses the QuizProgressService for consistent progress handling.
     */
    async loadProgress() {
        try {
            console.log('[BaseQuiz] loadProgress called for quiz:', this.quizName);
            console.log('[BaseQuiz] this.player before load:', JSON.stringify({
                exists: !!this.player,
                currentScenario: this.player?.currentScenario,
                questionHistoryLength: this.player?.questionHistory?.length
            }));
            
            if (!this.quizProgressService) {
                console.error('[BaseQuiz] QuizProgressService not initialized');
                return false;
            }
            
            const progressResult = await this.quizProgressService.getQuizProgress(this.quizName);
            console.log('[BaseQuiz] progressResult:', {
                success: progressResult.success,
                hasData: !!progressResult.data,
                dataKeys: progressResult.data ? Object.keys(progressResult.data) : []
            });
            
            if (!progressResult.success || !progressResult.data) {
                console.log('[BaseQuiz] No progress found or failed to load');
                return false;
            }
            
            const progressData = progressResult.data;
            console.log('[BaseQuiz] progressData:', JSON.stringify({
                experience: progressData.experience,
                questionHistoryLength: progressData.questionHistory?.length,
                currentScenario: progressData.currentScenario
            }));
            
            // Ensure player object exists before updating
            if (!this.player) {
                console.error('[BaseQuiz] this.player is undefined! Cannot load progress.');
                return false;
            }
            
            // Update player state
            this.player.experience = progressData.experience || 0;
            this.player.questionHistory = progressData.questionHistory || [];
            this.player.currentScenario = progressData.currentScenario || 0;
            
            console.log('[BaseQuiz] this.player after load:', JSON.stringify({
                experience: this.player.experience,
                questionHistoryLength: this.player.questionHistory.length,
                currentScenario: this.player.currentScenario
            }));

            return true;
        } catch (error) {
            console.error('[BaseQuiz] Error loading progress:', error);
            return false;
        }
    }
    
    /**
     * Saves quiz progress using the QuizProgressService
     */
    async saveProgress(status = null) {
        try {
            if (!this.quizProgressService) {
                console.error('[BaseQuiz] QuizProgressService not initialized');
                return false;
            }
            
            const progressData = {
                quizName: this.quizName,
                experience: this.player.experience,
                questionHistory: this.player.questionHistory,
                currentScenario: this.player.currentScenario,
                questionsAnswered: this.player.questionHistory.length,
                scorePercentage: this.calculateScore(),
                status: status,
                lastUpdated: new Date().toISOString()
            };
            
            const result = await this.quizProgressService.saveQuizProgress(this.quizName, progressData);
            return result.success;
        } catch (error) {
            console.error('[BaseQuiz] Error saving progress:', error);
            return false;
        }
    }

    showQuestion() {
        if (this.isLoading) return;

        const currentScenario = this.getCurrentScenario();
        if (!currentScenario) {
            this.finishQuiz();
            return;
        }

        // Record start time for this question
        this.questionStartTime = Date.now();

        // Update UI with current scenario
        document.getElementById('scenario-title').textContent = currentScenario.title;
        document.getElementById('scenario-description').textContent = currentScenario.description;
        
        const optionsContainer = document.getElementById('options-container');
        optionsContainer.innerHTML = ''; 
        
        currentScenario.options.forEach((option, index) => {
            const button = document.createElement('button');
            button.className = 'quiz-option';
            button.textContent = option.text;
            button.dataset.index = index;
            optionsContainer.appendChild(button);
        });

        // Re-attach event listeners
        this.initializeEventListeners();
        
        // Only check once if timer should be disabled (using already set timerDisabled flag)
        if (this.timePerQuestion === 0 || this.timerDisabled) {
            console.log('[Quiz] Timer is disabled in showQuestion, hiding timer container');
            const timerContainer = document.getElementById('timer-container');
            if (timerContainer) {
                timerContainer.style.display = 'none';
            }
        } else {
            // Initialize timer for the new question
            this.initializeTimer();
        }
    }

    handleOptionSelect(optionElement) {
        // Clear the timer when an option is selected
        if (this.questionTimer) {
            clearInterval(this.questionTimer);
        }

        const currentScenario = this.getCurrentScenario();
        const selectedOption = currentScenario.options[optionElement.dataset.index];
        const correctOption = currentScenario.options.reduce((best, option) =>
            (option?.experience ?? -Infinity) > (best?.experience ?? -Infinity) ? option : best
        , currentScenario.options[0]);
        const isCorrect = selectedOption === correctOption || selectedOption?.isCorrect === true;

        // Ensure downstream UI and history consumers have explicit correctness.
        selectedOption.isCorrect = isCorrect;
        
        // Calculate time spent on this question
        const timeSpent = this.questionStartTime ? Date.now() - this.questionStartTime : null;
        
        // Record the choice
        this.player.questionHistory.push({
            scenarioId: currentScenario.id,
            scenario: currentScenario,
            selectedOption: selectedOption.text,
            selectedAnswer: selectedOption,
            outcome: selectedOption.outcome,
            experience: selectedOption.experience,
            isCorrect,
            timeSpent: timeSpent,
            timedOut: false
        });

        // Update experience
        this.player.experience += selectedOption.experience;

        // Show outcome
        this.showOutcome(selectedOption);
    }

    showOutcome(option) {
        // Note: Screen transitions are handled by individual quiz files
        // This method only handles the content and configuration

        // Check quiz configuration for feedback visibility
        const showFeedback = this.quizConfiguration?.showQuestionFeedback !== false;
        
        if (showFeedback) {
            // Show detailed feedback with Correct/Incorrect headers
            const outcomeContent = document.querySelector('.outcome-content');
            if (outcomeContent) {
                // Prepare the outcome message
                let outcomeHeader = option.isCorrect ? 'Correct!' : 'Incorrect';
                let outcomeMessage = option.outcome || '';
                
                // Add timed out message if applicable
                if (option.isTimeout) {
                    outcomeHeader = 'Time\'s Up!';
                    outcomeMessage = 'You ran out of time. This question is marked as incorrect.';
                }
                
                outcomeContent.innerHTML = `
                    <h3>${outcomeHeader}</h3>
                    <p>${outcomeMessage}</p>
                    <p class="result">${option.isCorrect ? 'Correct answer!' : 'Try again next time.'}</p>
                    ${option.isTimeout ? '<p class="timeout-warning">Remember to answer within the time limit!</p>' : ''}
                    <button id="continue-btn" class="submit-button">Continue</button>
                `;
            }
        } else {
            // Show neutral feedback
            const outcomeText = document.getElementById('outcome-text');
            if (outcomeText) {
                if (option.isTimeout) {
                    outcomeText.textContent = `Thank you. Moving to the next question.`;
                } else {
                    outcomeText.textContent = `Thank you for your answer. Let's continue to the next question.`;
                }
            }
        }

        // Get the rewards container
        const rewardsDiv = document.getElementById('rewards');
        
        // Always hide rewards - they should never be shown to users
        if (rewardsDiv) {
            rewardsDiv.style.display = 'none';
        }

        // Update progress display
        this.updateProgress();
        
        // Setup continue button functionality
        this.setupContinueButton();
    }
    
    setupContinueButton() {
        // Find the continue button in the outcome screen
        const continueBtn = document.getElementById('continue-btn');
        if (continueBtn) {
            // Remove any existing event listeners to avoid duplicates
            continueBtn.replaceWith(continueBtn.cloneNode(true));
            const newContinueBtn = document.getElementById('continue-btn');
            
            // Add event listener to continue button
            newContinueBtn.addEventListener('click', () => {
                console.log('[Quiz] Continue button clicked');
                this.nextScenario();
            });
        } else {
            console.warn('[Quiz] Continue button not found in outcome screen');
        }
    }
    
    nextScenario() {
        // Hide outcome screen and show game screen
        if (this.outcomeScreen && this.gameScreen) {
            this.outcomeScreen.classList.add('hidden');
            this.gameScreen.classList.remove('hidden');
        }
        
        // Display next scenario
        this.displayScenario();
    }

    nextQuestion() {
        // Increment current scenario
        this.player.currentScenario++;

        // Hide the guide button after the first question
        if (this.player.currentScenario > 0) {
            console.log('[Guide] Beyond first question, hiding guide button');
            this.showGuideButton = false;
            this.updateGuideButton(); // Remove the button from the UI
        }

        // Hide outcome screen and show game screen
        this.outcomeScreen.classList.add('hidden');
        this.gameScreen.classList.remove('hidden');

        // Display next scenario
        this.displayScenario();
    }

    displayScenario() {
        // Get the current scenarios based on progress
        const currentScenarios = this.getCurrentScenarios();
        const questionCount = this.player.questionHistory.length;

        // Check if we've answered all questions
        if (questionCount >= this.totalQuestions) {
            console.log('[BaseQuiz] All questions answered, ending game');
            this.endGame(false);
            return;
        }
        
        // Get the next scenario based on current progress
        let scenario;
        let currentLevelIndex;
        
        // Determine which level we're in and set the correct index
        if (questionCount < 5) {
            // Basic questions (0-4)
            currentLevelIndex = questionCount;
        } else if (questionCount < 10) {
            // Intermediate questions (5-9)
            currentLevelIndex = questionCount - 5;
        } else {
            // Advanced questions (10-14)
            currentLevelIndex = questionCount - 10;
        }
        
        // Get the scenario from the current randomized scenarios
        scenario = currentScenarios[currentLevelIndex];
        
        if (!scenario) {
            console.error('[BaseQuiz] No scenario found for current progress. Question count:', questionCount);
            this.endGame(true);
            return;
        }

        // Update UI with current scenario
        const titleElement = document.getElementById('scenario-title');
        const descriptionElement = document.getElementById('scenario-description');
        const optionsContainer = document.getElementById('options-container');

        if (titleElement) titleElement.textContent = scenario.title;
        if (descriptionElement) descriptionElement.textContent = scenario.description;
        if (optionsContainer) {
            optionsContainer.innerHTML = '';

            // Use the enhanced shuffle method
            const shuffledOptions = this.shuffleScenarioOptions(scenario);

            shuffledOptions.forEach((option, idx) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option';
                optionDiv.innerHTML = `
                    <input type="radio" 
                        name="option" 
                        value="${option.originalIndex}" 
                        id="option${idx}"
                        tabindex="0"
                        aria-label="${option.text}"
                        role="radio">
                    <label for="option${idx}">${option.text}</label>
                `;
                
                // Enhance option interactivity using the BaseQuiz helper method
                const radioInput = optionDiv.querySelector('input[type="radio"]');
                this.enhanceOptionInteractivity(optionDiv, radioInput, option.text);
                
                optionsContainer.appendChild(optionDiv);
            });
        }

        // Record start time for this question
        this.questionStartTime = Date.now();

        // Only check once if timer should be disabled (using already set timerDisabled flag)
        if (this.timePerQuestion === 0 || this.timerDisabled) {
            console.log('[Quiz] Timer is disabled, hiding timer container');
            const timerContainer = document.getElementById('timer-container');
            if (timerContainer) {
                timerContainer.style.display = 'none';
            }
        } else {
            // Initialize timer for the new question
            this.initializeTimer();
        }

        // Update progress display
        this.updateProgress();
    }

    async finishQuiz() {
        // Clear any running timer
        if (this.questionTimer) {
            clearInterval(this.questionTimer);
        }

        this.isLoading = true;
        try {
            if (!this.player.name) {
                throw new Error('No user found, cannot save progress');
            }

            const user = new QuizUser(this.player.name);
            const score = this.calculateScore();
            
            // First save the quiz result
            const saveResult = await user.saveQuizResult(
                this.quizName,
                score,
                this.player.experience,
                this.player.questionHistory
            );

            if (!saveResult) {
                throw new Error('Failed to save quiz results');
            }

            // Then update the quiz score
            const updateResult = await user.updateQuizScore(this.quizName, score);
            if (!updateResult) {
                throw new Error('Failed to update quiz score');
            }

            // Check for auto-reset settings
            try {
                console.log(`[Auto-Reset] Checking auto-reset settings for quiz: ${this.quizName}`);
                const response = await this.apiService.getAutoResetSettings();
                console.log('[Auto-Reset] Got settings response:', response);
                
                if (response.success) {
                    const autoReset = response.data.find(s => s.quizName === this.quizName);
                    console.log('[Auto-Reset] Found setting for this quiz:', autoReset);
                    
                    if (autoReset && autoReset.enabled) {
                        console.log('[Auto-Reset] Setting is enabled, fetching completed users');
                        // Get all users who have completed the quiz
                        const completedUsersResponse = await this.apiService.getCompletedUsers(this.quizName);
                        console.log('[Auto-Reset] Completed users response:', completedUsersResponse);
                        
                        if (completedUsersResponse.success) {
                            const completedUsers = completedUsersResponse.data;
                            console.log(`[Auto-Reset] Found ${completedUsers.length} completed users`);
                            
                            // Calculate reset time based on completion time and reset period
                            const resetTime = new Date(Date.now() + (autoReset.resetPeriod * 60 * 1000));
                            console.log(`[Auto-Reset] Calculated reset time: ${resetTime.toISOString()}`);
                            
                            // Schedule resets for all completed users
                            for (const username of completedUsers) {
                                console.log(`[Auto-Reset] Creating scheduled reset for user: ${username}`);
                                const scheduleResponse = await this.apiService.createScheduledReset(
                                    username,
                                    this.quizName,
                                    resetTime.toISOString()
                                );
                                console.log(`[Auto-Reset] Schedule creation response:`, scheduleResponse);
                            }
                            
                            console.log(`[Auto-Reset] Scheduled auto-reset for ${this.quizName} at ${resetTime.toISOString()} for ${completedUsers.length} users`);
                        } else {
                            console.error('[Auto-Reset] Failed to get completed users:', completedUsersResponse);
                        }
                    } else {
                        console.log('[Auto-Reset] No enabled auto-reset setting found for this quiz');
                    }
                } else {
                    console.error('[Auto-Reset] Failed to get auto-reset settings:', response);
                }
            } catch (error) {
                console.error('[Auto-Reset] Error in auto-reset process:', error);
            }

            // Clear any local storage data for this quiz
            this.clearQuizLocalStorage(user.username, this.quizName);
            
            // Redirect to home page
            window.location.href = '/';
        } catch (error) {
            console.error('Failed to save quiz results:', error);
            this.showError(error.message || 'Failed to save results. Please try again.');
        } finally {
            this.isLoading = false;
        }
    }

    clearQuizLocalStorage(username, quizName) {
        const variations = [
            quizName,                                              // original
            quizName.toLowerCase(),                               // lowercase
            quizName.toUpperCase(),                               // uppercase
            quizName.replace(/-/g, ''),                           // no hyphens
            quizName.replace(/([A-Z])/g, '-$1').toLowerCase(),    // kebab-case
            quizName.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), // camelCase
            quizName.replace(/-/g, '_'),                          // snake_case
        ];

        // Add CMS-specific variations if relevant
        if (quizName.toLowerCase().includes('cms')) {
            variations.push(
                'CMS-Testing',
                'cms-testing',
                'cmsTesting',
                'CMS_Testing',
                'cms_testing'
            );
        }

        variations.forEach(variant => {
            localStorage.removeItem(`quiz_progress_${username}_${variant}`);
            localStorage.removeItem(`quizResults_${username}_${variant}`);
        });
    }

    normalizeQuizName(quizName) {
        if (!quizName) return '';
        
        // Convert to lowercase first for consistent comparisons
        const lowerName = typeof quizName === 'string' ? quizName.toLowerCase() : '';
        
        // Special case for tester-mindset variations
        if (lowerName.includes('tester') && 
            (lowerName.includes('mindset') || lowerName.includes('mind'))) {
            return 'tester-mindset';
        }
        
        // Specific handling for the communication quiz, which is particularly problematic
        if (lowerName.includes('communic') || lowerName.includes('communi')) {
            console.log(`[BaseQuiz] Normalizing "${quizName}" to "communication"`);
            return 'communication';
        }
        
        // Specific handling for the script-metrics quiz
        if (lowerName.includes('script') && 
            (lowerName.includes('metric') || lowerName.includes('troubleshoot'))) {
            console.log(`[BaseQuiz] Normalizing "${quizName}" to "script-metrics-troubleshooting"`);
            return 'script-metrics-troubleshooting';
        }
        
        // Special case for CMS testing
        if (lowerName.includes('cms') || lowerName.includes('content-management')) {
            console.log(`[BaseQuiz] Normalizing "${quizName}" to "cms-testing"`);
            return 'cms-testing';
        }
        
        // If already in kebab-case format, keep it as is
        if (lowerName === quizName && lowerName.includes('-')) {
            return lowerName;
        }
        
        // Otherwise standardize to kebab-case consistently
        const normalized = lowerName
            .replace(/([A-Z])/g, '-$1')
            .replace(/_{1,}/g, '-')
            .replace(/--+/g, '-')
            .replace(/^-+|-+$/g, '');
            
        console.log(`[BaseQuiz] Normalized "${quizName}" to "${normalized}"`);
        return normalized;
    }

    calculateScore() {
        // Score is based on correctness percentage (XP is no longer the scoring source of truth)
        try {
            const history = Array.isArray(this.player?.questionHistory) ? this.player.questionHistory : [];
            const totalAnswered = history.length;
            if (totalAnswered <= 0) return 0;

            const correct = history.filter(q => this.isHistoryItemCorrect(q)).length;
            const pct = Math.round((correct / Math.max(1, totalAnswered)) * 100);
            return Math.min(100, Math.max(0, pct));
        } catch (e) {
            console.error('[BaseQuiz] Error calculating score percentage:', e);
            return 0;
        }
    }

    getCorrectOption(scenario) {
        const options = Array.isArray(scenario?.options) ? scenario.options : [];
        if (!options.length) return null;
        return options.reduce((best, option) =>
            (Number(option?.experience) > Number(best?.experience) ? option : best)
        , options[0]);
    }

    isSameOption(selectedAnswer, correctOption) {
        if (!selectedAnswer || !correctOption) return false;
        if (selectedAnswer === correctOption) return true;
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

    isHistoryItemCorrect(item) {
        if (!item || item.timedOut === true || item.selectedAnswer?.isTimeout === true) {
            return false;
        }
        if (typeof item.isCorrect === 'boolean') {
            return item.isCorrect;
        }
        if (typeof item.selectedAnswer?.isCorrect === 'boolean') {
            return item.selectedAnswer.isCorrect === true;
        }
        return this.isSameOption(item.selectedAnswer, this.getCorrectOption(item.scenario));
    }

    getTimeoutOutcome() {
        return TIMEOUT_OUTCOME;
    }

    getReviewOutcome(item, isCorrect) {
        if (item?.timedOut === true || item?.selectedAnswer?.isTimeout === true) {
            return TIMEOUT_OUTCOME;
        }
        const outcome = item?.selectedAnswer?.outcome || item?.outcome || '';
        if (!isCorrect && SUCCESS_OUTCOME_PATTERN.test(String(outcome).trim())) {
            return 'This question was marked incorrect. A successful comment can appear if the timer expired and the selected option happened to be the right one.';
        }
        return outcome;
    }

    recordQuestionResult({ selectedAnswer, scenario, timedOut = false, timeSpent = null }) {
        const recordedAnswer = {
            text: selectedAnswer?.text || '',
            outcome: timedOut ? TIMEOUT_OUTCOME : (selectedAnswer?.outcome || ''),
            experience: timedOut ? 0 : (Number(selectedAnswer?.experience) || 0),
            originalIndex: selectedAnswer?.originalIndex,
            isCorrect: false,
            isTimeout: Boolean(timedOut)
        };
        const correctOption = this.getCorrectOption(scenario);
        recordedAnswer.isCorrect = !timedOut && this.isSameOption(selectedAnswer, correctOption);

        this.player.questionHistory.push({
            scenario,
            selectedAnswer: recordedAnswer,
            outcome: recordedAnswer.outcome,
            experience: recordedAnswer.experience,
            isCorrect: recordedAnswer.isCorrect,
            timedOut: Boolean(timedOut),
            timeSpent
        });

        return recordedAnswer;
    }

    updateHeaderProgress() {
        const totalQuestions = this.totalQuestions || 15;
        const questionsCompleted = this.player?.questionHistory?.length || 0;
        const quizCompleted = questionsCompleted >= totalQuestions;
        const questionNumber = quizCompleted ? totalQuestions : Math.min(questionsCompleted + 1, totalQuestions);
        const progressPercentage = Math.min(100, (questionsCompleted / totalQuestions) * 100);

        const questionProgress = document.getElementById('question-progress');
        if (questionProgress) {
            questionProgress.textContent = `Question: ${questionNumber}/${totalQuestions}`;
        }

        const progressFill = document.getElementById('progress-fill');
        if (progressFill) {
            progressFill.classList.add('progress-fill');
            progressFill.style.width = `${progressPercentage}%`;
        }

        const levelIndicator = document.getElementById('level-indicator');
        if (levelIndicator && typeof this.getCurrentLevel === 'function') {
            levelIndicator.textContent = `Level: ${this.getCurrentLevel()}`;
        }
    }

    getPerformanceMessage(scorePercentage) {
        const thresholds = Array.isArray(this.config?.performanceThresholds)
            ? this.config.performanceThresholds
            : [];
        const hasPassed = scorePercentage >= this.passPercentage;
        const failMessage = thresholds.find(t => t?.threshold === 0)?.message
            || 'Keep practicing and try again.';

        if (!hasPassed) {
            return failMessage;
        }

        if (!thresholds.length) {
            return 'Great work — you passed!';
        }

        const match = thresholds.find(t =>
            typeof t?.threshold === 'number'
            && t.threshold >= this.passPercentage
            && scorePercentage >= t.threshold
            && t.threshold > 0
        );
        return match?.message || 'Great work — you passed!';
    }

    renderEndScreenDetails(scorePercentage) {
        // Performance summary
        const performanceEl = document.getElementById('performance-summary');
        if (performanceEl) {
            const msg = this.getPerformanceMessage(scorePercentage);
            performanceEl.textContent = msg;
        }

        // Question review
        const reviewEl = document.getElementById('question-review');
        if (reviewEl) {
            const history = Array.isArray(this.player?.questionHistory) ? this.player.questionHistory : [];
            if (!history.length) {
                reviewEl.innerHTML = '<div class="review-item">No answers recorded.</div>';
            } else {
                reviewEl.innerHTML = history.map((q, i) => {
                    const isCorrect = this.isHistoryItemCorrect(q);
                    const answerText = q?.selectedAnswer?.text || q?.selectedAnswer?.label || q?.selectedAnswer?.value || 'Answer';
                    const outcome = this.getReviewOutcome(q, isCorrect);
                    const outcomeHtml = outcome ? `<div class="review-outcome">${String(outcome)}</div>` : '';
                    return `
                        <div class="review-item ${isCorrect ? 'correct' : 'incorrect'}">
                            <div class="review-title">Q${i + 1}: ${isCorrect ? 'Correct' : 'Incorrect'}</div>
                            <div class="review-answer"><strong>Your answer:</strong> ${String(answerText)}</div>
                            ${outcomeHtml}
                        </div>
                    `;
                }).join('');
            }
        }

        // Recommendations
        const recEl = document.getElementById('recommendations');
        if (recEl) {
            if (scorePercentage >= this.passPercentage) {
                recEl.innerHTML = `
                    <ul class="recommendations-list">
                        <li>Nice work — try another quiz category to keep building momentum.</li>
                        <li>Review any incorrect questions above to reinforce the key takeaways.</li>
                    </ul>
                `;
            } else {
                recEl.innerHTML = `
                    <ul class="recommendations-list">
                        <li>Review the incorrect questions above and re-try the quiz.</li>
                        <li>Aim for at least ${this.passPercentage}% to pass.</li>
                    </ul>
                `;
            }
        }
    }

    getCurrentScenario() {
        const totalAnswered = this.player.questionHistory.length;
        
        // Progress through levels based only on question count
        if (totalAnswered >= 10) {
            return this.advancedScenarios;
        } else if (totalAnswered >= 5) {
            return this.intermediateScenarios;
        }
        return this.basicScenarios;
    }

    getCurrentLevel() {
        const totalAnswered = this.player.questionHistory.length;
        
        // Progress through levels based only on question count
        if (totalAnswered >= 10) {
            return 'Advanced';
        } else if (totalAnswered >= 5) {
            return 'Intermediate';
        }
        return 'Basic';
    }

    async handleAnswer(selectedAnswer) {
        if (this.isLoading) return;

        try {
            this.isLoading = true;

            // Clear timer if exists
            if (this.questionTimer) {
                clearInterval(this.questionTimer);
            }

            // Add to question history
            this.player.questionHistory.push({
                scenario: this.currentScenario,
                selectedAnswer: selectedAnswer,
                isCorrect: selectedAnswer.isCorrect,
                timeSpent: this.questionStartTime ? Date.now() - this.questionStartTime : null
            });

            // Update experience
            const maxXP = (Number.isFinite(this.maxXP) && this.maxXP > 0) ? this.maxXP : 300;
            this.player.experience = Math.min(
                maxXP,
                this.player.experience + (selectedAnswer.experience || 0)
            );

            // Increment scenario counter
            this.player.currentScenario++;
            
            // CRITICAL FIX: Show outcome screen BEFORE saving to prevent UI freeze
            // This ensures users can continue even if API is slow or timing out (Render cold start)
            if (this.gameScreen && this.outcomeScreen) {
                this.gameScreen.classList.add('hidden');
                this.outcomeScreen.classList.remove('hidden');
            }

            // Show outcome using configuration-aware method
            this.showOutcome(selectedAnswer);
            
            // Save progress asynchronously - don't block the UI
            // If Render is sleeping, this might take 30+ seconds, but user can continue
            this.saveProgress().catch(error => {
                console.error('[BaseQuiz] Failed to save progress (non-blocking):', error);
                // Progress loss is acceptable vs frozen UI
            });
        } catch (error) {
            console.error('[BaseQuiz] Error handling answer:', error);
            // Even if anything fails, still show the outcome screen so user can continue
            if (this.gameScreen && this.outcomeScreen) {
                this.gameScreen.classList.add('hidden');
                this.outcomeScreen.classList.remove('hidden');
            }
            this.showOutcome(selectedAnswer);
        } finally {
            this.isLoading = false;
        }
    }

    forceShowGuideButton(url = "https://example.com/guide") {
        console.log(`[Guide] Guide buttons have been disabled in quiz pages and only appear on the index page`);
        return false;
    }

    ensureGuideInitialized() {
        console.log('[Guide] Guide buttons have been disabled in quiz pages and only appear on the index page');
        return false;
    }

    forceEnableGuide(quizName = null, guideUrl = "https://example.com/quiz-guide") {
        console.log(`[Guide] Guide buttons have been disabled in quiz pages and only appear on the index page`);
        return {
            enabled: false,
            message: "Guide buttons only appear on the index page"
        };
    }

    enableGuideButton(guideUrl = "https://example.com/quiz-guide") {
        console.log(`[Guide] Guide buttons have been disabled in quiz pages and only appear on the index page`);
        return {
            enabled: false,
            message: "Guide buttons only appear on the index page"
        };
    }

    async endGame(failed = false) {
        try {
            // Calculate final score
            const scorePercentage = this.calculateScore();
            const hasPassed = !failed && scorePercentage >= this.passPercentage;
        
            // Save final progress
            await this.saveProgress(hasPassed ? 'passed' : 'failed');
        
            // Update UI
            if (this.gameScreen) this.gameScreen.classList.add('hidden');
            if (this.outcomeScreen) this.outcomeScreen.classList.add('hidden');
            if (this.endScreen) this.endScreen.classList.remove('hidden');

            // Keep the header progress accurate, then hide it on the final screen
            this.updateHeaderProgress();
            const quizProgress = document.getElementById('quiz-progress')
                || document.querySelector('.quiz-progress')
                || document.querySelector('.quiz-header-progress');
            if (quizProgress) {
                quizProgress.style.display = 'none';
            }

            // Check if we should show detailed results or just thank you
            const showResults = this.quizConfiguration?.showEndResults !== false;
            
            if (!showResults) {
                // Show simple thank you message instead of results
                const endScreen = document.getElementById('end-screen');
                if (endScreen) {
                    endScreen.innerHTML = `
                        <div class="thank-you-container" style="text-align: center; padding: 40px; max-width: 600px; margin: 0 auto;">
                            <div style="font-size: 72px; margin-bottom: 20px;">🎉</div>
                            <h2 style="color: #2c3e50; margin-bottom: 20px;">Thank You!</h2>
                            <p style="color: #6c757d; font-size: 1.2rem; line-height: 1.6; margin-bottom: 30px;">
                                Thank you for completing the quiz. Your responses have been recorded.
                            </p>
                            <a href="../index.html" class="back-link" style="display: inline-block; padding: 12px 24px; background: #007bff; color: white; text-decoration: none; border-radius: 6px; font-size: 1.1rem; transition: background 0.3s ease;" onmouseover="this.style.background='#0056b3'" onmouseout="this.style.background='#007bff'">
                                ← Back to Hub
                            </a>
                        </div>
                    `;
                }
            } else {
                // Show detailed results (original behavior)
                // Update final score display
                const finalScoreElement = document.getElementById('final-score');
                if (finalScoreElement) {
                    finalScoreElement.textContent = `Final Score: ${scorePercentage}%`;
                }

                // Update quiz complete header
                const quizCompleteHeader = document.querySelector('#end-screen h2');
                if (quizCompleteHeader) {
                    quizCompleteHeader.textContent = hasPassed ? 'Quiz Complete!' : 'Quiz Failed!';
                }

                // Populate the end-screen sections (performance summary, question review, recommendations)
                this.renderEndScreenDetails(scorePercentage);
            }

            // Clear any timers
            if (this.questionTimer) {
                clearInterval(this.questionTimer);
            }
        } catch (error) {
            console.error('[BaseQuiz] Error ending game:', error);
        }
    }

    // Display the outcome of an answer, without showing XP
    displayOutcome(selectedAnswer) {
        if (!this.outcomeScreen) return;
        
        // Show outcome screen
        if (this.gameScreen) {
            this.gameScreen.classList.add('hidden');
            this.outcomeScreen.classList.remove('hidden');
        }
        
        // Update outcome display with only the selected answer outcome
        let outcomeText = selectedAnswer.outcome;
        const outcomeElement = document.getElementById('outcome-text');
        if (outcomeElement) {
            outcomeElement.textContent = outcomeText;
        }
        
        // Show if answer was correct
        const isCorrect = selectedAnswer.isCorrect;
        const resultElement = document.getElementById('result-text');
        if (resultElement) {
            resultElement.textContent = isCorrect ? 'Correct!' : 'Incorrect';
            resultElement.className = isCorrect ? 'correct' : 'incorrect';
        }
        
    }

    /**
     * Shows and starts the timer for the current question
     */
    showTimer() {
        // Check if timer is disabled (0 seconds)
        if (this.timePerQuestion <= 0) {
            console.log('[Quiz] Timer is disabled (set to 0 seconds)');
            const timerContainer = document.getElementById('timer-container');
            if (timerContainer) {
                timerContainer.style.display = 'none';
            }
            return;
        }

        // Timer is enabled, show and start it
        const timerContainer = document.getElementById('timer-container');
        if (timerContainer) {
            timerContainer.style.display = 'block';
        }
        
        // Reset timer state
        this.timeLeft = this.timePerQuestion;
        this.timerStarted = true;
        
        // Update timer display
        const timerElement = document.getElementById('timer');
        if (timerElement) {
            timerElement.textContent = this.timeLeft;
        }
        
        console.log(`[Quiz] Starting timer with ${this.timePerQuestion} seconds`);
        
        // Clear any existing timer interval
        if (this.timerInterval) {
            clearInterval(this.timerInterval);
        }
        
        // Start the countdown
        this.timerInterval = setInterval(() => {
            this.timeLeft -= 1;
            
            if (timerElement) {
                timerElement.textContent = this.timeLeft;
            }
            
            if (this.timeLeft <= 0) {
                console.log('[Quiz] Timer expired, moving to next question');
                clearInterval(this.timerInterval);
                this.timerInterval = null;
                this.handleTimerExpired();
            }
        }, 1000);
    }

    /**
     * Handles behavior when a quiz timer runs out
     * @param {boolean} autoAdvance - Whether to automatically advance to the next question
     */
    handleTimerExpired(autoAdvance = false) {
        console.log('[Quiz] Timer expired');
        
        this.logQuestionTimeout();
        
        if (autoAdvance) {
            console.log('[Quiz] Auto-advancing to next question');
            this.moveToNextQuestion();
        } else {
            // Disable answer buttons
            this.disableAnswerButtons();
            
            // Show timeout notification
            const notification = document.getElementById('timer-expired-notification');
            if (notification) {
                notification.classList.add('show');
                setTimeout(() => {
                    notification.classList.remove('show');
                }, 3000);
            }
        }
    }
    
    /**
     * Logs when a question times out
     */
    logQuestionTimeout() {
        console.log(`[Quiz] Question ${this.currentQuestionIndex + 1} timed out after ${this.timePerQuestion} seconds`);
        
        // Add to results as timed out
        this.results.push({
            questionIndex: this.currentQuestionIndex,
            question: this.questions[this.currentQuestionIndex].question,
            userAnswer: null,
            correctAnswer: this.questions[this.currentQuestionIndex].correctAnswer,
            timedOut: true,
            timeTaken: this.timePerQuestion
        });
        
        // Mark as answered to prevent double-counting
        this.currentQuestionAnswered = true;
    }

    /**
     * Disables all answer buttons to prevent further answers
     */
    disableAnswerButtons() {
        console.log('[Quiz] Disabling answer buttons');
        
        const answerButtons = document.querySelectorAll('.answer-option');
        answerButtons.forEach(button => {
            button.disabled = true;
            button.classList.add('disabled');
        });
    }

    /**
     * Loads saved progress including randomized scenarios
     * @returns {boolean} - Whether progress was successfully loaded
     */
    async loadProgress() {
        try {
            if (!this.quizProgressService) {
                console.error('[BaseQuiz] QuizProgressService not initialized');
                return false;
            }
            
            const progressResult = await this.quizProgressService.getQuizProgress(this.quizName);
            
            if (!progressResult.success || !progressResult.data) {
                return false;
            }
            
            const progressData = progressResult.data;
            
            // Update player state
            this.player.experience = progressData.experience || 0;
            this.player.questionHistory = progressData.questionHistory || [];
            this.player.currentScenario = progressData.currentScenario || 0;

                return true;
        } catch (error) {
            console.error('[BaseQuiz] Error loading progress:', error);
            return false;
        }
    }

    /**
     * Cleans up any existing quiz instances and prepares for a new quiz
     * @param {string} currentQuizName - The name of the quiz being initialized
     * @static
     * @returns {void}
     */
    static clearQuizInstances(currentQuizName) {
        console.log(`[BaseQuiz] Clearing any existing quiz instances before starting ${currentQuizName}`);
        
        // Clear any existing quiz instances from the window object
        for (let key in window) {
            if (key.toLowerCase().includes('quiz') && typeof window[key] === 'object') {
                delete window[key];
            }
        }
        
        // Clear any localStorage entries with conflicting quiz names
        // This prevents cross-contamination between quizzes
        if (currentQuizName) {
            const username = localStorage.getItem('username');
            if (username) {
                // Remove any quiz-specific localStorage items from other quizzes
                const quizTypes = Object.values(QUIZ_CATEGORIES).flat();
                
                quizTypes.forEach(quizType => {
                    // Skip the current quiz
                    if (quizType === currentQuizName) return;
                    
                    // Remove temporary randomized scenarios
                    for (let key in localStorage) {
                        // Clean up randomized scenarios from other quizzes
                        if (key.startsWith(`randomized_${quizType}_`) ||
                            key === `${quizType}_last_scenario` ||
                            key === `${quizType}_level` ||
                            key === `${quizType}_score`) {
                            console.log(`[BaseQuiz] Removing conflicting localStorage key: ${key}`);
                            localStorage.removeItem(key);
                        }
                    }
                });
            }
        }
    }

    // Add a diagnostic function after loadProgress
    async logQuizProgressDiagnostics() {
        try {
            const username = localStorage.getItem('username');
            if (!username) {
                console.error('[Quiz][Diagnostics] No username found');
                return;
            }

            const quizName = this.quizName;
            const normalizedQuizName = this.normalizeQuizName(quizName);
            
            console.group(`[Quiz][Diagnostics] Quiz Progress for: ${quizName}`);
            console.log(`Normalized quiz name: ${normalizedQuizName}`);
            
            // Check localStorage
            const storageKey = `quiz_progress_${username}_${normalizedQuizName}`;
            const localStorageData = localStorage.getItem(storageKey);
            console.log(`LocalStorage key: ${storageKey}`);
            console.log(`LocalStorage data exists: ${!!localStorageData}`);
            
            if (localStorageData) {
                try {
                    const parsed = JSON.parse(localStorageData);
                    console.log('LocalStorage data:', parsed);
                } catch (e) {
                    console.error('Failed to parse localStorage data:', e);
                }
            }
            
            // Check API data
            try {
                const apiProgress = await this.apiService.getQuizProgress(normalizedQuizName);
                console.log('API quiz progress:', apiProgress);
            } catch (e) {
                console.error('Failed to fetch API progress:', e);
            }
            
            console.groupEnd();
        } catch (e) {
            console.error('[Quiz][Diagnostics] Error in diagnostics:', e);
        }
    }

    async initializeQuizConfiguration() {
        try {
            console.log('[Quiz] Loading quiz configuration settings...');
            const response = await this.apiService.getPublicQuizConfiguration();
            console.log('[Quiz] Configuration API response:', response);
            
            if (response.success && response.data) {
                this.quizConfiguration = response.data;
                console.log('[Quiz] Quiz configuration loaded:', this.quizConfiguration);
                console.log('[Quiz] showQuestionFeedback:', this.quizConfiguration.showQuestionFeedback);
                console.log('[Quiz] showEndResults:', this.quizConfiguration.showEndResults);
            } else {
                console.warn('[Quiz] Failed to load quiz configuration, using defaults');
                console.log('[Quiz] Using default configuration:', this.quizConfiguration);
            }
        } catch (error) {
            console.error('[Quiz] Error loading quiz configuration:', error);
            console.log('[Quiz] Using default configuration due to error:', this.quizConfiguration);
            // Keep defaults
        }
    }

    async initializePassSettings() {
        try {
            const response = await this.apiService.getQuizPassSettings();
            if (!response?.success || !response.data) {
                return;
            }

            const normalizedQuizName = this.quizName ? this.normalizeQuizName(this.quizName) : null;
            const defaultPercentage = typeof response.data.defaultPercentage === 'number'
                ? response.data.defaultPercentage
                : 70;
            const quizPercentages = response.data.quizPercentages || {};
            const quizSpecificPercentage = normalizedQuizName ? quizPercentages[normalizedQuizName] : undefined;

            if (typeof quizSpecificPercentage === 'number' && Number.isFinite(quizSpecificPercentage)) {
                this.passPercentage = quizSpecificPercentage;
            } else {
                this.passPercentage = defaultPercentage;
            }

            console.log(`[Quiz] Pass percentage configured to ${this.passPercentage}% for quiz: ${normalizedQuizName || this.quizName}`);
        } catch (error) {
            console.warn('[Quiz] Failed to load pass settings, keeping current pass percentage:', error);
        }
    }

    async waitForSettings() {
        return this.initializeSettings();
    }

    async initializeSettings() {
        if (!this.settingsReady) {
            this.settingsReady = this._initializeSettingsInternal();
        }
        return this.settingsReady;
    }

    async _initializeSettingsInternal() {
        // Make sure we have the quiz name set
        if (!this.quizName) {
            this.quizName = this.detectQuizNameFromPage();
            console.log('[Quiz] Setting quiz name:', this.quizName);
        }
        
        // Log diagnostics information
        console.log('[Quiz] Running diagnostics for quiz:', this.quizName);
        await this.logQuizProgressDiagnostics();
        
        // Initialize quiz configuration
        await this.initializeQuizConfiguration();

        // Initialize pass percentage settings
        await this.initializePassSettings();
        
        // Initialize guide settings
        if (this.quizName) {
            console.log('[Quiz] Initializing guide settings');
            await this.initializeGuideSettings();
        }
        
        // Create a global reference for debugging
        window.quizHelper = this;
        
        // Initialize timer settings
        console.log('[Quiz] Initializing timer settings...');
        await this.initializeTimerSettings();
        console.log('[Quiz] Timer settings initialized, timePerQuestion:', this.timePerQuestion);
    }

    clearUIState() {
        // Clear any existing transition messages
        const transitionContainer = document.getElementById('level-transition-container');
        if (transitionContainer) {
            transitionContainer.innerHTML = '';
            transitionContainer.classList.remove('active');
        }
        
        // Clear any existing timer
        if (this.questionTimer) {
            clearInterval(this.questionTimer);
        }
    }

    getSelectedAnswer() {
        const selectedOption = document.querySelector('input[name="option"]:checked');
        if (!selectedOption) return null;

        const currentScenarios = this.getCurrentScenarios();
        const scenario = currentScenarios[this.player.currentScenario];
        const originalIndex = parseInt(selectedOption.value);
        
        return scenario.options[originalIndex];
    }
    
    /**
     * Shuffles scenario options using enhanced Fisher-Yates algorithm with crypto randomness
     * This ensures uniform distribution of correct answers across all positions
     * @param {Object} scenario - The scenario object containing options to shuffle
     * @returns {Array} - Array of shuffled options with originalIndex preserved
     */
    shuffleScenarioOptions(scenario) {
        if (!scenario || !scenario.options || !Array.isArray(scenario.options)) {
            console.error('[BaseQuiz] Invalid scenario or options provided to shuffleScenarioOptions');
            return [];
        }

        // Create a copy of options with their original indices
        const shuffledOptions = scenario.options.map((option, index) => ({
            ...option,
            originalIndex: index
        }));
        
        // Enhanced shuffle algorithm using Fisher-Yates with better randomization
        // This ensures more uniform distribution of answers across all quizzes
        for (let i = shuffledOptions.length - 1; i > 0; i--) {
            // Use crypto.getRandomValues for better randomness if available
            let randomValue;
            if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
                const array = new Uint32Array(1);
                window.crypto.getRandomValues(array);
                randomValue = array[0] / (0xffffffff + 1);
            } else {
                randomValue = Math.random();
            }
            
            const j = Math.floor(randomValue * (i + 1));
            [shuffledOptions[i], shuffledOptions[j]] = [shuffledOptions[j], shuffledOptions[i]];
        }

        return shuffledOptions;
    }

    /**
     * Enhances option interactivity for better click handling and rapid selection
     * Call this method after creating option elements to improve user experience
     * @param {HTMLElement} optionDiv - The option div element
     * @param {HTMLInputElement} radioInput - The radio input element
     * @param {string} optionText - The option text for accessibility
     */
    enhanceOptionInteractivity(optionDiv, radioInput, optionText) {
        // Add a processing flag to prevent multiple simultaneous selections
        let isProcessing = false;
        
        // Helper function to select this option
        const selectOption = () => {
            if (isProcessing || radioInput.checked) return;
            
            isProcessing = true;
            
            // Remove selected class and uncheck all other options
            document.querySelectorAll('.option').forEach(opt => {
                opt.classList.remove('selected');
                const input = opt.querySelector('input[type="radio"]');
                if (input && input !== radioInput) {
                    input.checked = false;
                }
            });
            
            // Select this option
            radioInput.checked = true;
            optionDiv.classList.add('selected');
            
            // Trigger change event for consistency
            radioInput.dispatchEvent(new Event('change', { bubbles: true }));
            
            // Reset processing flag after a short delay
            setTimeout(() => {
                isProcessing = false;
            }, 50);
        };
        
        // Add click handler to the entire option div for better responsiveness
        optionDiv.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            selectOption();
        });
        
        // Also add click handler to the radio input itself
        radioInput.addEventListener('click', (e) => {
            e.stopPropagation();
            selectOption();
        });
        
        // Add change handler to the radio input for native behavior
        radioInput.addEventListener('change', (e) => {
            if (radioInput.checked && !isProcessing) {
                // Remove selected class from all other options
                document.querySelectorAll('.option').forEach(opt => {
                    if (opt !== optionDiv) {
                        opt.classList.remove('selected');
                    }
                });
                optionDiv.classList.add('selected');
            }
        });
        
        // Add keyboard support for accessibility
        optionDiv.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectOption();
            }
        });
        
        // Make the option div focusable for keyboard navigation
        optionDiv.setAttribute('tabindex', '0');
        optionDiv.setAttribute('role', 'radio');
        optionDiv.setAttribute('aria-label', optionText);
    }

    /**
     * Format quiz name from kebab-case to Title Case
     * @param {string} quizName - The quiz name to format
     * @returns {string} Formatted quiz name
     */
    formatQuizName(quizName) {
        if (!quizName) return '';
        
        // Special case for CMS Testing display name only
        if (quizName.toLowerCase() === 'cms-testing') {
            return 'CMS Testing (CRUD)';
        }
        
        return quizName
            .split('-')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }
    
    /**
     * Display the quiz name in the UI
     * This method should be called when the quiz starts to show the quiz name to the user
     */
    displayQuizName() {
        try {
            // Create or update quiz name display element
            let quizNameElement = document.getElementById('quiz-name-display');
            
            if (!quizNameElement) {
                // Create the quiz name display element if it doesn't exist
                quizNameElement = document.createElement('div');
                quizNameElement.id = 'quiz-name-display';
                quizNameElement.className = 'quiz-name-display';
                
                // Find the quiz header to insert the name display
                const quizHeader = document.querySelector('.quiz-header');
                if (quizHeader) {
                    // Insert after the back link but before progress info
                    const backLink = quizHeader.querySelector('.back-link');
                    const progressSection = quizHeader.querySelector('.quiz-progress, .quiz-header-progress');
                    
                    if (backLink && progressSection) {
                        // Insert between back link and progress section
                        quizHeader.insertBefore(quizNameElement, progressSection);
                    } else if (backLink) {
                        // Insert after back link
                        if (backLink.nextSibling) {
                            quizHeader.insertBefore(quizNameElement, backLink.nextSibling);
                        } else {
                            quizHeader.appendChild(quizNameElement);
                        }
                    } else {
                        // Insert at the beginning of the header
                        quizHeader.insertBefore(quizNameElement, quizHeader.firstChild);
                    }
                } else {
                    // Fallback: insert at the beginning of the quiz container
                    const quizContainer = document.querySelector('.quiz-container');
                    if (quizContainer) {
                        quizContainer.insertBefore(quizNameElement, quizContainer.firstChild);
                    }
                }
            }
            
            // Set the quiz name content
            const formattedName = this.formatQuizName(this.quizName);
            quizNameElement.textContent = formattedName;
            quizNameElement.setAttribute('aria-label', `Current quiz: ${formattedName}`);
            
            // Add special styling for long quiz names (>20 characters or >2 words with long words)
            const isLongName = formattedName.length > 20 || 
                             (formattedName.split(' ').length > 2 && formattedName.split(' ').some(word => word.length > 8));
            
            if (isLongName) {
                quizNameElement.classList.add('long-name');
                console.log(`[BaseQuiz] Applied long-name styling for: ${formattedName}`);
            } else {
                quizNameElement.classList.remove('long-name');
            }
            
            console.log(`[BaseQuiz] Displayed quiz name: ${formattedName}`);
        } catch (error) {
            console.error('[BaseQuiz] Error displaying quiz name:', error);
        }
    }
}

// Self-executing function to initialize guide buttons
(function() {
    // Direct method to initialize guide buttons for all quizzes
    function initializeQuizGuides() {
        // Buttons were moved to the index page, no longer needed in quiz pages
        console.log('[Guide] Guide buttons have been moved to index page cards and disabled in quiz pages');
        return false;
    }

    // Wait for the DOM to load completely
    window.addEventListener('DOMContentLoaded', function() {
        console.log('[Guide] Guide buttons have been moved to index page cards and disabled in quiz pages');
    });
    
    // Also check after a longer delay for single page apps or slow-loading pages
    setTimeout(function() {
        console.log('[Guide] Guide buttons have been moved to index page cards and disabled in quiz pages');
    }, 3000);
})();

export class QuizPlayer {
    constructor(username) {
        this.username = username;
        this.questionHistory = [];
        this.currentScenario = null;
    }

    addQuestionToHistory(question, selectedAnswer) {
        this.questionHistory.push({
            questionId: question.id,
            selectedAnswer: selectedAnswer.text,
            isCorrect: selectedAnswer.isCorrect,
            timestamp: new Date().toISOString()
        });
    }

    getCorrectAnswerCount() {
        return this.questionHistory.filter(q => q.isCorrect).length;
    }

    getScorePercentage() {
        return Math.round((this.getCorrectAnswerCount() / 15) * 100);
    }

    hasPassed() {
        return this.getScorePercentage() >= 70;
    }
} 