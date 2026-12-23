import { APIService } from './api-service.js?v=quiz-catalog-20260914';
import { QuizProgressService } from './services/QuizProgressService.js';
import {
    DEFAULT_QUIZ_CATEGORIES,
    catalogToMap,
    getQuizCategories,
    normalizeCatalogPayload,
    setCachedCatalog
} from './quiz-catalog.js?v=quiz-catalog-20260914';

export const QUIZ_CATEGORIES = DEFAULT_QUIZ_CATEGORIES;

export class QuizList {
    constructor() {
        this.apiService = new APIService();
        this.quizProgressService = new QuizProgressService();
        this.quizTypes = Object.values(QUIZ_CATEGORIES).flat();
    }

    async init() {
        await this.displayQuizzes();
    }

    async displayQuizzes() {
        try {
            // Get user data first
            const userData = await this.apiService.getUserData();
            if (!userData.success) {
                throw new Error('Failed to get user data');
            }

            const catalogFromUser = normalizeCatalogPayload(userData.data?.quizCatalog);
            let quizCategories;
            if (catalogFromUser) {
                setCachedCatalog(catalogFromUser, true);
                quizCategories = catalogToMap(catalogFromUser);
            } else {
                quizCategories = await getQuizCategories(this.apiService);
            }
            this.quizTypes = Object.values(quizCategories).flat();

            const { userType, allowedQuizzes = [], hiddenQuizzes = [] } = userData.data;
            
            // Get quiz progress using the same service as index.js
            const progressResult = await this.quizProgressService.getAllQuizProgress();
            const quizProgress = progressResult.success ? progressResult.data : {};
            
            // All accounts now use hiddenQuizzes logic
            console.log('Quiz visibility debug:', {
                userType,
                hiddenQuizzes,
                totalQuizTypes: this.quizTypes.length,
                quizProgress
            });

            // Filter quizzes based on visibility
            const visibleQuizTypes = this.quizTypes.filter(quizType => {
                const quizLower = quizType.toLowerCase();
                // Quiz is visible if not in hiddenQuizzes
                return !hiddenQuizzes.includes(quizLower);
            });

            // Create categories HTML
            const categoriesHTML = Object.entries(quizCategories).map(([category, quizzes]) => {
                // Filter visible quizzes for this category
                const visibleQuizzes = quizzes.filter(quiz => {
                    const quizLower = quiz.toLowerCase();
                    if (hiddenQuizzes.includes(quizLower)) {
                        return false;
                    }
                    return true;
                });

                if (visibleQuizzes.length === 0) {
                    return ''; // Skip empty categories
                }

                // Create quiz items HTML for this category
                const quizItemsHTML = visibleQuizzes.map(quizName => {
                    const quizLower = quizName.toLowerCase();
                    const normalizedQuizId = this.quizProgressService.normalizeQuizName(quizLower);
                    const quizScore = quizProgress[normalizedQuizId] || {};
                    
                    const questionsAnswered = quizScore.questionsAnswered || 0;
                    
                    // Only determine progress text, let index.js handle all status classes
                    let progressText = '';
                    
                    if (questionsAnswered === 15) {
                        progressText = '15/15';
                    } else if (questionsAnswered > 0) {
                        progressText = `${questionsAnswered}/15`;
                    }
                    
                    // Don't set any status class - let index.js handle all status logic
                    return `
                        <div class="quiz-item-wrapper">
                            <a href="pages/${quizLower}-quiz.html" class="quiz-item" data-quiz="${quizLower}" aria-label="Start ${this.formatQuizName(quizName)} quiz">
                                <div class="quiz-pass-fail" role="status" id="${quizLower}-pass-fail" style="display: none;"></div>
                                <div class="quiz-completion" role="status" id="${quizLower}-progress">${progressText}</div>
                                <div class="quiz-info">
                                    <div>
                                        <div class="quiz-icon" aria-hidden="true">
                                            <img src="./assets/badges/${quizLower}.svg" alt="${this.formatQuizName(quizName)} icon" 
                                                 onerror="this.src='./assets/badges/default.svg'">
                                        </div>
                                        <h3 class="quiz-title">${this.formatQuizName(quizName)}</h3>
                                    </div>
                                    <div class="quiz-description">${this.getQuizDescription(quizName)}</div>
                                </div>
                            </a>
                            <div class="guide-button-container">
                                <a href="pages/${quizLower}-quiz.html"
                                   class="quiz-go-button"
                                   tabindex="0"
                                   aria-label="Go to ${this.formatQuizName(quizName)} quiz">
                                    Go to Quiz
                                </a>
                                <a class="quiz-guide-button" 
                                   data-quiz="${quizLower}" 
                                   href="#" 
                                   tabindex="0" 
                                   aria-label="View guide for ${this.formatQuizName(quizName)}" 
                                   role="button">
                                    View Guide
                                </a>
                            </div>
                        </div>
                    `;
                }).join('');

                // Calculate category progress
                const categoryProgress = visibleQuizzes.reduce((acc, quizName) => {
                    const quizLower = quizName.toLowerCase();
                    const progress = quizProgress[quizLower] || {};
                    return acc + (progress.questionsAnswered === 15 ? 1 : 0);
                }, 0);

                // Determine if this category should use two-column layout
                const usesTwoColumns = visibleQuizzes.length > 5;
                const quizListClass = usesTwoColumns ? 'quiz-list quiz-list-two-column' : 'quiz-list';

                return `
                    <div class="category-card ${usesTwoColumns ? 'category-card-wide' : ''}" role="listitem">
                        <div class="category-header">
                            ${category}
                        </div>
                        <div class="${quizListClass}" role="list">
                            ${quizItemsHTML}
                        </div>
                        <div class="category-progress" role="status">
                            <div class="progress-text">Progress: ${categoryProgress}/${visibleQuizzes.length} Complete</div>
                            <div class="progress-bar">
                                <div class="progress-fill" style="width: ${(categoryProgress / visibleQuizzes.length) * 100}%" aria-hidden="true"></div>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            // Update the container
            const container = document.getElementById('quizList');
            if (container) {
                if (categoriesHTML) {
                    container.innerHTML = categoriesHTML;
                } else {
                    container.innerHTML = '<p class="no-quizzes">No quizzes available for your account.</p>';
                }
            }
        } catch (error) {
            console.error('Error displaying quizzes:', error);
            const container = document.getElementById('quizList');
            if (container) {
                container.innerHTML = '<p class="error">Failed to load quizzes. Please try again later.</p>';
            }
        }
    }

    formatQuizName(name) {
        // Special case for CMS Testing display name only
        if (name.toLowerCase() === 'cms-testing') {
            return 'CMS Testing (CRUD)';
        }
        
        return name.split('-')
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    getQuizDescription(quizName) {
        const descriptions = {
            'communication': 'Develop effective communication skills in testing',
            'initiative': 'Learn to take initiative in testing scenarios',
            'time-management': 'Optimize your testing workflow',
            'tester-mindset': 'Develop critical thinking skills',
            'risk-analysis': 'Analyze risks in testing scenarios',
            'risk-management': 'Manage risks in testing scenarios',
            'non-functional': 'Test non-functional requirements',
            'test-support': 'Learn to support testing activities',
            'issue-verification': 'Verify issues in testing scenarios',
            'build-verification': 'Verify builds in testing scenarios',
            'issue-tracking-tools': 'Use issue tracking tools effectively',
            'reports': 'Create and analyze test reports effectively',
            'raising-tickets': 'Learn best practices for raising and managing tickets',
            'cms-testing': 'Test CMS systems',
            'email-testing': 'Test email functionality',
            'content-copy': 'Test content and copy proofing',
            'locale-testing': 'Test localization',
            'script-metrics-troubleshooting': 'Analyze script metrics and troubleshoot issues',
            'standard-script-testing': 'Practise the standard script testing approach',
            'test-types-tricks': 'Learn test types and tricks',
            'automation-interview': 'Review your understanding of automation testing',
            'fully-scripted': 'Test fully scripted scenarios',
            'exploratory': 'Explore and test without predefined scripts',
            'sanity-smoke': 'Learn sanity and smoke testing',
            'functional-interview': 'Review your understanding of functional testing',
            'ticket-template': 'Learn best practices for raising and managing tickets'
        };
        return descriptions[quizName] || 'Master essential testing skills';
    }
} 