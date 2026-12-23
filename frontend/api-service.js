import { config } from './config.js';
import { getAuthToken, setAuthToken, clearTokens, setRefreshToken } from './auth.js';
import { DEFAULT_QUIZ_CATEGORIES } from './quiz-catalog.js?v=quiz-catalog-20260914';

export class APIService {
    constructor() {
        this.baseUrl = this.getApiBaseUrl();
        this.scheduledResetInterval = null;
        // DISABLED: Scheduled reset checking is now handled by backend
        // this.startScheduledResetCheck() - removed to prevent duplicate processing
        
        // Request deduplication cache
        this.requestCache = new Map();
        this.cacheTimeout = 5000; // 5 seconds
    }
    
    startScheduledResetCheck() {
        // DISABLED: Scheduled reset checking is now handled by backend
        // All frontend reset processing has been moved to backend to prevent duplicates
        console.log('Frontend scheduled reset checking is disabled - handled by backend');
        return;
    }

    stopScheduledResetCheck() {
        if (this.scheduledResetInterval) {
            clearInterval(this.scheduledResetInterval);
            this.scheduledResetInterval = null;
        }
    }
    
    // Helper method for request deduplication
    async deduplicatedRequest(cacheKey, requestFunction) {
        const now = Date.now();
        
        // Check if we have a cached result that's still valid
        if (this.requestCache.has(cacheKey)) {
            const cached = this.requestCache.get(cacheKey);
            if (now - cached.timestamp < this.cacheTimeout) {
                // console.log(`Using cached result for ${cacheKey}`);
                return cached.result;
            }
        }
        
        // Check if request is already in progress
        if (this.requestCache.has(`${cacheKey}_pending`)) {
            const pendingPromise = this.requestCache.get(`${cacheKey}_pending`);
            // console.log(`Waiting for pending request: ${cacheKey}`);
            return await pendingPromise;
        }
        
        // Execute the request and cache the promise
        const requestPromise = requestFunction();
        this.requestCache.set(`${cacheKey}_pending`, requestPromise);
        
        try {
            const result = await requestPromise;
            
            // Cache the successful result
            this.requestCache.set(cacheKey, {
                result: result,
                timestamp: now
            });
            
            // Remove the pending flag
            this.requestCache.delete(`${cacheKey}_pending`);
            
            return result;
        } catch (error) {
            // Remove the pending flag on error
            this.requestCache.delete(`${cacheKey}_pending`);
            throw error;
        }
    }

    // Helper method to get the API base URL with fallback logic
    getApiBaseUrl() {
        const hostname = window.location.hostname;
        const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';

        if (isLocal) {
            console.log('Using local API');
            return 'http://localhost:10000/api';
        }

        // Canonical production API endpoint for all non-local origins.
        return 'https://learning-hub-api.zoonou.com/api';
    }

    // Helper method to get admin auth header
    getAdminAuthHeader() {
        const adminToken = localStorage.getItem('adminToken');
        return adminToken ? { 'Authorization': `Bearer ${adminToken}` } : {};
    }

    // Admin-specific fetch method
    async fetchWithAdminAuth(url, options = {}) {
        try {
            // Skip auth check on admin login page
            if (window.location.pathname.includes('admin-login.html')) {
                console.log('On admin login page, skipping admin auth check');
                throw new Error('Cannot fetch with admin auth on login page');
            }
            
            const adminToken = localStorage.getItem('adminToken');
            if (!adminToken) {
                throw new Error('No admin token found. Please login again.');
            }
            
            // Ensure we have the correct URL (handle both absolute and relative URLs)
            const fullUrl = url.startsWith('http') ? url : 
                          url.startsWith('/') ? `${this.baseUrl.replace(/\/api$/, '')}${url}` : 
                          `${this.baseUrl}/${url.replace(/^api\//, '')}`;
            
            // Prepare headers with authentication
            const headers = {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${adminToken}`,
                ...(options.headers || {})
            };
            
            // Merge options
            const mergedOptions = {
                method: 'GET',
                ...options,
                headers,
                credentials: 'include'
            };
            
            console.log('Fetching with admin auth:', {
                url: fullUrl,
                hasToken: !!adminToken,
                method: mergedOptions.method
            });
            
            // Perform the fetch
            const response = await fetch(fullUrl, mergedOptions);
            
            // Check for unauthorized response
            if (response.status === 401) {
                console.error('Admin fetch received 401 Unauthorized', fullUrl);
                localStorage.removeItem('adminToken');
                throw new Error('You have been logged out. Please login again.');
            }
            
            // Better handling of error responses
            if (!response.ok) {
                const statusText = response.statusText || `HTTP error ${response.status}`;
                console.error(`Admin fetch error: ${statusText}`, fullUrl);

                let errorMessage = `Request failed: ${statusText}`;
                try {
                    const errorData = await response.json();
                    if (errorData && errorData.message) {
                        errorMessage = errorData.message;
                    }
                } catch (jsonError) {
                    // Keep the generic status message when the body is not JSON
                }
                throw new Error(errorMessage);
            }
            
            try {
                // Try to parse the response as JSON
                const data = await response.json();
                return data;
            } catch (jsonParseError) {
                console.warn('Response is not valid JSON:', fullUrl);
                // For API endpoints that don't return JSON, return the raw response
                return { success: true, message: 'Response received but was not JSON' };
            }
        } catch (error) {
            console.error('Error in fetchWithAdminAuth:', error, url);
            
            // Special handling for network errors
            if (error.name === 'TypeError' && error.message.includes('network')) {
                return { 
                    success: false, 
                    error: 'Network error. Please check your connection.',
                    status: 'network_error'
                };
            }
            
            throw error;
        }
    }

    // Regular user authentication methods
    async login(username, password) {
        try {
            const response = await fetch(`${this.baseUrl}/users/login`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({ username, password })
            });

            const data = await response.json();
            
            if (!response.ok || !data.success) {
                throw new Error(data.message || 'Login failed');
            }

            if (data.token) {
                localStorage.setItem('token', data.token);
                localStorage.setItem('username', data.username);
                if (data.refreshToken) {
                    localStorage.setItem('refreshToken', data.refreshToken);
                }
            }

            return data;
        } catch (error) {
            console.error('Login error:', error);
            throw error;
        }
    }

    async adminLogin(username, password) {
        try {
            // Get the current API base URL
            const apiBaseUrl = this.baseUrl;
            console.log('Attempting admin login:', { 
                username, 
                url: `${apiBaseUrl}/admin/login`,
                apiBaseUrl
            });
            
            if (!apiBaseUrl) {
                console.error('API base URL is not defined');
                throw new Error('API configuration error. Please check your network connection and try again.');
            }
            
            // Check if the server is reachable before attempting the login
            try {
                const pingResponse = await fetch(`${apiBaseUrl}/health`, { 
                    method: 'GET',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    credentials: 'include',
                    // Add timeout to prevent hanging requests
                    signal: AbortSignal.timeout(5000) // 5 second timeout
                });
                
                if (!pingResponse.ok) {
                    console.warn('API health check failed before login attempt');
                }
            } catch (pingError) {
                console.warn('Could not connect to API server:', pingError);
                // Continue with login attempt anyway
            }
            
            const response = await fetch(`${apiBaseUrl}/admin/login`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({ username, password }),
                // Add timeout to prevent hanging requests
                signal: AbortSignal.timeout(10000) // 10 second timeout
            });

            console.log('Admin login response status:', response.status);
            
            // Try to read the response text first
            const text = await response.text();
            console.log('Admin login response text:', text);

            // Then parse it as JSON if possible
            let data;
            try {
                data = JSON.parse(text);
            } catch (e) {
                console.error('Failed to parse response as JSON:', e);
                throw new Error('Invalid response from server');
            }

            if (!response.ok) {
                throw new Error(data.message || 'Admin login failed');
            }

            // Store the admin token in localStorage
            if (data.token) {
                localStorage.setItem('adminToken', data.token);
                console.log('Admin token stored successfully');
            } else {
                console.warn('No admin token received from server');
            }

            return data;
        } catch (error) {
            // Check if this is a network error
            if (error.name === 'TypeError' && error.message === 'Failed to fetch') {
                console.error('Admin login network error - server may be unreachable:', error);
                throw new Error('Server connection failed. Please check your network connection and try again.');
            }
            
            console.error('Admin login error:', error);
            throw error;
        }
    }

    async getAllUsers() {
        try {
            console.log('Fetching all users');
            const apiBaseUrl = this.baseUrl;
            
            if (!apiBaseUrl) {
                console.error('API base URL is not defined');
                return { 
                    success: false, 
                    message: 'API configuration error',
                    data: []
                };
            }
            
            const adminToken = localStorage.getItem('adminToken');
            if (!adminToken) {
                console.error('No admin token found when trying to fetch users');
                return { 
                    success: false, 
                    message: 'Authentication required',
                    data: []
                };
            }

            const response = await fetch(`${this.baseUrl}/admin/users`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${adminToken}`
                },
                credentials: 'include'
            });

            if (!response.ok) {
                console.error(`Failed to fetch users: ${response.status} ${response.statusText}`);
                return { 
                    success: false, 
                    message: `Server error: ${response.status}`,
                    data: []
                };
            }

            // Read response text first
            const text = await response.text();
            console.log('Raw users response:', text);
            
            // Try to parse as JSON
            let data;
            try {
                data = JSON.parse(text);
            } catch (e) {
                console.error('Failed to parse response as JSON:', e);
                return { 
                    success: false, 
                    message: 'Invalid server response',
                    data: []
                };
            }

            // Check for users in different possible response structures
            let users = [];
            
            if (data && data.users && Array.isArray(data.users)) {
                // API returns { success: true, users: [...] }
                users = data.users;
                console.log(`Found ${users.length} users in 'users' property`);
            } else if (data && data.data && Array.isArray(data.data)) {
                // API returns { success: true, data: [...] }
                users = data.data;
                console.log(`Found ${users.length} users in 'data' property`);
            } else if (Array.isArray(data)) {
                // API returns direct array of users
                users = data;
                console.log(`Found ${users.length} users in direct array`);
            } else {
                console.error('Response does not contain users array in any expected format:', data);
                return {
                    success: true,
                    message: 'No users found or invalid data format',
                    data: []
                };
            }
            
            return {
                success: true,
                data: users
            };
        } catch (error) {
            console.error('Error fetching all users:', error);
            return { 
                success: false, 
                message: error.message || 'Error fetching users',
                data: []
            };
        }
    }

    async register(username, password) {
        try {
            console.log('Attempting registration:', { username, url: `${this.baseUrl}/users/register` });
            
            const response = await fetch(`${this.baseUrl}/users/register`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({ username, password })
            });

            console.log('Registration response status:', response.status);
            
            // Try to read the response text first
            const text = await response.text();
            console.log('Registration response text:', text);

            // Then parse it as JSON if possible
            let data;
            try {
                data = JSON.parse(text);
            } catch (e) {
                console.error('Failed to parse response as JSON:', e);
                throw new Error('Invalid response from server');
            }

            if (!response.ok) {
                throw new Error(data.message || 'Registration failed');
            }

            return data;
        } catch (error) {
            console.error('Registration error:', error);
            throw error;
        }
    }

    async verifyToken() {
        try {
            const token = getAuthToken();
            if (!token) {
                return { valid: false };
            }

            const response = await fetch(`${this.baseUrl}/users/verify-token`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json'
                },
                credentials: 'include'
            });

            const text = await response.text();
            console.log('Token verification response:', text);

            let data;
            try {
                data = JSON.parse(text);
            } catch (e) {
                console.error('Failed to parse token verification response:', e);
                return { valid: false };
            }

            return data;
        } catch (error) {
            console.error('Token verification error:', error);
            return { valid: false };
        }
    }

    async refreshToken(refreshToken) {
        try {
            const response = await fetch(`${this.baseUrl}/users/refresh-token`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({ refreshToken })
            });

            const text = await response.text();
            console.log('Token refresh response:', text);

            let data;
            try {
                data = JSON.parse(text);
            } catch (e) {
                console.error('Failed to parse token refresh response:', e);
                throw new Error('Invalid response from server');
            }

            if (!response.ok) {
                throw new Error(data.message || 'Token refresh failed');
            }

            setAuthToken(data.token);
            return data;
        } catch (error) {
            console.error('Token refresh error:', error);
            clearTokens();
            throw error;
        }
    }

    async fetchWithAuth(url, options = {}) {
        const token = getAuthToken();
        if (!token) {
            throw new Error('No authentication token found');
        }

        // Create AbortController for timeout
        const controller = new AbortController();
        // Increase timeout to 20 seconds (was 15 seconds) to better handle quiz progress data in slow networks
        const timeoutId = setTimeout(() => controller.abort(), 20000); 
        
        try {
            // Ensure we have the correct URL (handle both absolute and relative URLs)
            const fullUrl = url.startsWith('http') ? url : url.startsWith('/') ? 
                `${this.baseUrl.replace(/\/api$/, '')}${url}` : 
                `${this.baseUrl}/${url.replace(/^api\//, '')}`;
            
            console.log(`[API] Fetching with auth: ${fullUrl}`);
            
            // Add signal to options if not already present
            const fetchOptions = {
                ...options,
                credentials: 'include',
                headers: {
                    ...options.headers,
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json',
                    'Content-Type': 'application/json'
                },
                mode: 'cors',
                signal: options.signal || controller.signal
            };

            const response = await fetch(fullUrl, fetchOptions);
            
            // Clear timeout since fetch completed
            clearTimeout(timeoutId);
            
            if (!response.ok) {
                if (response.status === 401) {
                    // Token expired, try to refresh
                    try {
                        const refreshToken = localStorage.getItem('refreshToken');
                        if (!refreshToken) {
                            throw new Error('No refresh token available');
                        }
                        
                        const refreshData = await this.refreshToken(refreshToken);
                        if (!refreshData.token) {
                            throw new Error('Failed to refresh token');
                        }

                        // Retry original request with new token
                        return await this.fetchWithAuth(url, options);
                    } catch (refreshError) {
                        // If refresh fails, clear tokens and redirect to login
                        clearTokens();
                        console.error('Authentication failed. Redirecting to login...');
                        setTimeout(() => {
                            window.location.href = '/login.html';
                        }, 1000);
                        throw new Error('Authentication failed. Please log in again.');
                    }
                }
                
                // Get the error text and try to parse as JSON
                const errorText = await response.text();
                let errorData;
                try {
                    errorData = JSON.parse(errorText);
                    throw new Error(errorData.message || `API error (${response.status}): ${response.statusText}`);
                } catch (e) {
                    // If parsing fails, use the raw text
                    throw new Error(`API error (${response.status}): ${errorText || response.statusText}`);
                }
            }
            
            // Try to parse the response as JSON
            const responseText = await response.text();
            try {
                const data = JSON.parse(responseText);
                return {
                    success: true,
                    data: data.data || data
                };
            } catch (e) {
                console.warn('[API] Response is not valid JSON:', responseText);
                return {
                    success: true,
                    data: responseText
                };
            }
        } catch (error) {
            // Clear timeout in case of error
            clearTimeout(timeoutId);
            
            // Special handling for abort errors (timeouts)
            if (error.name === 'AbortError') {
                throw new Error('Request timed out. Server may be busy, please try again later.');
            }
            
            // Network errors
            if (error.message && error.message.includes('Failed to fetch')) {
                throw new Error('Network error. Please check your internet connection and try again.');
            }
            
            console.error('[API] Request failed:', error);
            throw error;
        }
    }

    // Helper method for consistent quiz name normalization
    normalizeQuizName(quizName) {
        if (!quizName) return '';
        
        // Normalize to lowercase and trim
        const lowerName = typeof quizName === 'string' ? quizName.toLowerCase().trim() : '';
        
        const knownQuizNames = Object.values(DEFAULT_QUIZ_CATEGORIES).flat().map(name => name.toLowerCase());
        
        // If it's an exact match with our known list, return it directly
        if (knownQuizNames.includes(lowerName)) {
            return lowerName;
        }
        
        // Normalize to kebab-case
        const normalized = lowerName
            .replace(/([A-Z])/g, '-$1')  // Convert camelCase to kebab-case
            .replace(/_/g, '-')          // Convert snake_case to kebab-case
            .replace(/\s+/g, '-')        // Convert spaces to hyphens
            .replace(/-+/g, '-')         // Remove duplicate hyphens
            .replace(/^-|-$/g, '')       // Remove leading/trailing hyphens
            .toLowerCase();              // Ensure lowercase
        
        // Check if normalized version is in known list
        if (knownQuizNames.includes(normalized)) {
            return normalized;
        }
        
        // Return the normalized version for consistency
        return normalized;
    }

    // Generate common variations of quiz names to try with API/localStorage
    // NOTE: This method is now deprecated and should no longer be used
    // We are standardizing on a single normalizeQuizName result for all operations
    getQuizNameVariations(quizName) {
        console.warn('[API] getQuizNameVariations is deprecated, using normalized quiz name only');
        return [this.normalizeQuizName(quizName)];
    }

    async getQuizProgress(quizName) {
        try {
            console.log(`[API] Getting progress for quiz: ${quizName}`);
            
            // Normalize the quiz name - always use the standard normalized version
            const normalizedQuizName = this.normalizeQuizName(quizName);
            
            // ENHANCED RESET DETECTION: Check for reset flags before returning any progress
            const username = localStorage.getItem('username');
            const resetFlagChecks = {
                'window.CACHE_INVALIDATED': window.CACHE_INVALIDATED,
                'window.RESET_IN_PROGRESS': window.RESET_IN_PROGRESS,
                [`cache_invalidated_${username}_${normalizedQuizName}`]: localStorage.getItem(`cache_invalidated_${username}_${normalizedQuizName}`),
                [`force_reset_${username}_${normalizedQuizName}`]: localStorage.getItem(`force_reset_${username}_${normalizedQuizName}`),
                [`reset_timestamp_${username}`]: localStorage.getItem(`reset_timestamp_${username}`)
            };
            
            console.log('[API] Reset flag check:', resetFlagChecks);
            
            // SMART STALE FLAG DETECTION: Check if flags are recent (within last 5 minutes)
            // This prevents old/stale flags from blocking users while still catching real resets
            const MAX_FLAG_AGE_MS = 5 * 60 * 1000; // 5 minutes
            const now = Date.now();
            let hasValidResetFlag = false;
            let staleFlags = [];
            
            // Check timestamp-based flags
            const timestampFlags = [
                `cache_invalidated_${username}_${normalizedQuizName}`,
                `force_reset_${username}_${normalizedQuizName}`,
                `reset_timestamp_${username}`
            ];
            
            for (const flagKey of timestampFlags) {
                const flagValue = localStorage.getItem(flagKey);
                if (flagValue && flagValue !== 'null' && flagValue !== 'undefined') {
                    const flagTimestamp = parseInt(flagValue, 10);
                    const flagAge = now - flagTimestamp;
                    
                    if (flagAge < MAX_FLAG_AGE_MS) {
                        // Flag is fresh, honor it
                        hasValidResetFlag = true;
                        console.log(`[API] Fresh reset flag detected: ${flagKey} (age: ${Math.round(flagAge / 1000)}s)`);
                    } else {
                        // Flag is stale, mark for cleanup
                        staleFlags.push(flagKey);
                        console.warn(`[API] Stale reset flag detected: ${flagKey} (age: ${Math.round(flagAge / 1000)}s), will clear`);
                    }
                }
            }
            
            // Check window flags (these are session-based)
            if (window.CACHE_INVALIDATED || window.RESET_IN_PROGRESS) {
                hasValidResetFlag = true;
            }
            
            // Clear stale flags immediately
            if (staleFlags.length > 0) {
                console.log(`[API] Clearing ${staleFlags.length} stale reset flags`);
                staleFlags.forEach(flag => localStorage.removeItem(flag));
            }
            
            if (hasValidResetFlag) {
                const activeFlags = Object.entries(resetFlagChecks)
                    .filter(([key, value]) => value && value !== 'null' && value !== 'undefined')
                    .map(([key]) => key);
                console.warn(`[API] VALID RESET DETECTED: Returning fresh progress for ${quizName} due to reset flags:`, activeFlags);
                
                // IMPORTANT: Clear the reset flags immediately after detecting them
                // This prevents them from persisting and causing issues on subsequent loads
                localStorage.removeItem(`cache_invalidated_${username}_${normalizedQuizName}`);
                localStorage.removeItem(`force_reset_${username}_${normalizedQuizName}`);
                localStorage.removeItem(`reset_timestamp_${username}`);
                window.CACHE_INVALIDATED = false;
                window.RESET_IN_PROGRESS = false;
                console.log('[API] Reset flags cleared after processing');
                
                return {
                    success: true,
                    data: {
                        experience: 0,
                        questionsAnswered: 0,
                        status: 'not-started',
                        scorePercentage: 0,
                        currentScenario: 0,
                        questionHistory: []
                    }
                };
            }
            
            // If we only had stale flags, log that we're continuing normally
            if (staleFlags.length > 0) {
                console.log('[API] Stale flags cleared, continuing with normal progress load');
            }
            
            // ENHANCED: Check for cross-browser cache invalidation
            try {
                const cacheInvalidated = await this.checkCacheInvalidation(username, normalizedQuizName);
                if (cacheInvalidated) {
                    console.warn(`[API] CROSS-BROWSER RESET DETECTED: Returning fresh progress for ${quizName}`);
                    
                    // Clear reset flags after processing cross-browser reset too
                    localStorage.removeItem(`cache_invalidated_${username}_${normalizedQuizName}`);
                    localStorage.removeItem(`force_reset_${username}_${normalizedQuizName}`);
                    console.log('[API] Cross-browser reset flags cleared');
                    
                    return {
                        success: true,
                        data: {
                            experience: 0,
                            questionsAnswered: 0,
                            status: 'not-started',
                            scorePercentage: 0,
                            currentScenario: 0,
                            questionHistory: []
                        }
                    };
                }
            } catch (invalidationError) {
                console.warn(`[API] Error checking cross-browser cache invalidation for ${quizName}:`, invalidationError);
            }
            
            console.log(`[API] Using normalized quiz name: ${normalizedQuizName}`);
            
            // Add logging to help diagnose issues
            console.log(`[API] Current user: ${username || 'unknown'}`);
            
            // SERVER AS MASTER: Only fetch from API, never fallback to localStorage
            let response = null;
            
            // Fetch from API only
            try {
                console.log(`[API] Fetching progress from API for ${normalizedQuizName}`);
                
                // Add a clear URL log to help with debugging
                const apiUrl = `${this.baseUrl}/users/quiz-progress/${normalizedQuizName}`;
                console.log(`[API] Fetch URL: ${apiUrl}`);
                
                // Use try-catch here to isolate API errors
                const apiResponse = await this.fetchWithAuth(apiUrl);
                console.log(`[API] Raw API response for ${normalizedQuizName}:`, apiResponse);
                
                if (apiResponse && apiResponse.data && Object.keys(apiResponse.data).length > 0) {
                    // Verify API data has actual content
                    const apiHasProgress = 
                        (apiResponse.data.questionHistory && apiResponse.data.questionHistory.length > 0) ||
                        (apiResponse.data.questionsAnswered && apiResponse.data.questionsAnswered > 0);
                    
                    if (apiHasProgress) {
                    response = apiResponse;
                        console.log(`[API] Successfully got populated data from API for ${normalizedQuizName}`);
                    } else {
                        console.warn(`[API] API returned data but without any progress for ${normalizedQuizName}`);
                    }
                } else {
                    console.warn(`[API] API returned empty or invalid data for ${normalizedQuizName}`);
                }
            } catch (apiError) {
                console.error(`[API] Error fetching progress from API for ${normalizedQuizName}:`, apiError);
            }
            
            // SERVER AS MASTER: If no valid API data, return fresh defaults
            if (!response || !response.data || Object.keys(response.data || {}).length === 0) {
                console.log(`[API] No valid progress found in server for quiz ${quizName}, returning fresh defaults`);
                return {
                    success: true,
                    data: {
                        experience: 0,
                        questionsAnswered: 0,
                        status: 'not-started',
                        scorePercentage: 0,
                        currentScenario: 0,
                        questionHistory: []
                    }
                };
            }
            
            // Normalize the API data to ensure all required fields
            const apiData = response?.data || {};
            
            // Critical fix: Ensure experience is always a valid number
            let experienceValue = 0;
            if (apiData.experience !== undefined) {
                // Convert to number, default to 0 if NaN
                experienceValue = !isNaN(parseFloat(apiData.experience)) ? 
                    parseFloat(apiData.experience) : 0;
                
                // Log important diagnostic information
                console.log(`[API] Experience value from API: ${apiData.experience}, type: ${typeof apiData.experience}, parsed: ${experienceValue}`);
            }
            
            // Get questionHistory length for validation and derivation of questionsAnswered
            const questionHistoryLength = Array.isArray(apiData.questionHistory) ? apiData.questionHistory.length : 0;
            
            // Derive questionsAnswered from questionHistory if not provided or is zero
            let questionsAnswered = apiData.questionsAnswered;
            if ((!questionsAnswered || questionsAnswered === 0) && questionHistoryLength > 0) {
                questionsAnswered = questionHistoryLength;
                console.log(`[API] Derived questionsAnswered=${questionHistoryLength} from questionHistory.length for ${normalizedQuizName}`);
            } else {
                questionsAnswered = apiData.questionsAnswered || questionHistoryLength || 0;
            }
            
            const progress = {
                experience: experienceValue,
                questionsAnswered: questionsAnswered,
                status: apiData.status || 'not-started',
                scorePercentage: typeof apiData.scorePercentage === 'number' ? apiData.scorePercentage : 0,
                currentScenario: apiData.currentScenario || questionsAnswered || 0,
                questionHistory: apiData.questionHistory || [],
                randomizedScenarios: apiData.randomizedScenarios || {}
            };
            
            // Log the quiz state for debugging
            console.log(`[API] Quiz progress details for ${quizName}:`, {
                status: progress.status,
                currentScenario: progress.currentScenario,
                questionsAnswered: progress.questionsAnswered,
                questionHistoryLength: progress.questionHistory.length,
                experience: progress.experience,
                experienceType: typeof progress.experience
            });
            
            // SERVER AS MASTER: Always use server data, never localStorage fallbacks
            
            // Enhanced corruption check: look for NaN or undefined in critical fields
            let hasCorruptedData = false;
            const criticalFields = ['experience', 'questionsAnswered', 'currentScenario', 'scorePercentage'];
            
            for (const field of criticalFields) {
                if (isNaN(progress[field]) || progress[field] === undefined) {
                    console.warn(`[API] Found corrupted data in ${field}: ${progress[field]}`);
                    hasCorruptedData = true;
                    progress[field] = 0; // Reset to safe default
                }
            }
        
            
            if (!Array.isArray(progress.questionHistory)) {
                console.warn(`[API] Invalid questionHistory array, resetting to empty array`);
                progress.questionHistory = [];
            }
            
            // Ensure currentScenario is valid based on question history
            if (progress.questionHistory.length > 0 && progress.currentScenario === 0) {
                console.log(`[API] Fixing inconsistency: has ${progress.questionHistory.length} questions but currentScenario is 0`);
                progress.currentScenario = progress.questionHistory.length;
            }
            
            // SERVER AS MASTER: Never save to localStorage, only return server data
            
            return {
                success: true,
                data: progress
            };
            
        } catch (error) {
            console.error(`[API] Error in getQuizProgress for ${quizName}:`, error);
            
            // SERVER AS MASTER: On any error, return fresh defaults
            return {
                success: true,
                data: {
                    experience: 0,
                    questionsAnswered: 0,
                    status: 'not-started',
                    scorePercentage: 0,
                    currentScenario: 0,
                    questionHistory: []
                }
            };
        }
    }

    async adminLogout() {
        try {
            const adminToken = localStorage.getItem('adminToken');
            if (adminToken) {
                await fetch(`${this.baseUrl}/admin/logout`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${adminToken}`,
                        'Content-Type': 'application/json'
                    },
                    credentials: 'include'
                }).catch(console.error); // Don't throw if server logout fails
            }
        } finally {
            localStorage.removeItem('adminToken');
        }
    }

    async getQuizQuestions(username, quizName, options = {}) {
        const cacheKey = `getQuizQuestions_${username}_${quizName}`;

        const fetchFn = async () => {
            try {
                console.log(`Fetching quiz questions for ${username}/${quizName}`);
                const cacheBust = options.bypassCache ? `?_=${Date.now()}` : '';
                const response = await this.fetchWithAdminAuth(
                    `${this.baseUrl}/admin/users/${username}/quiz-questions/${encodeURIComponent(quizName)}${cacheBust}`
                );
                console.log('Raw quiz questions response:', response);
                
                // If the response itself is not successful
                if (!response.success) {
                    console.error('Failed to fetch quiz questions:', response);
                    throw new Error(response.message || 'Failed to fetch quiz questions');
                }

                // If there's no data or no question history
                if (!response.data) {
                    console.warn('No data found in response:', response);
                    return {
                        success: true,
                        data: {
                            questionHistory: [],
                            totalQuestions: 0,
                            score: 0,
                            experience: 0,
                            lastActive: null
                        }
                    };
                }

                // Ensure questionHistory is an array
                if (!Array.isArray(response.data.questionHistory)) {
                    console.warn('Question history is not an array:', response.data);
                    response.data.questionHistory = [];
                }

                return {
                    success: true,
                    data: {
                        questionHistory: response.data.questionHistory || [],
                        totalQuestions: response.data.totalQuestions || 0,
                        score: response.data.score || 0,
                        experience: response.data.experience || 0,
                        lastActive: response.data.lastActive || null
                    }
                };
            } catch (error) {
                console.error(`Failed to fetch quiz questions for ${username}/${quizName}:`, error);
                throw error;
            }
        };

        if (options.bypassCache) {
            this.clearQuizQuestionsCache(username, quizName);
            return fetchFn();
        }

        return this.deduplicatedRequest(cacheKey, fetchFn);
    }

    async getQuizScenarios(quizName) {
        // Map quiz names to their local scenario file paths
        const localScenarioMap = {
            'tester-mindset': '/data/testerMindset-scenarios.js',
            'communication': '/data/communication-scenarios.js',
            // Add more mappings as needed
        };

        if (localScenarioMap[quizName]) {
            try {
                const module = await import(localScenarioMap[quizName]);
                console.log('Loaded scenario module:', module);
                const scenarios = module.testerMindsetScenarios || module.communicationScenarios || module.default;
                console.log('Loaded scenarios:', scenarios);
                return { scenarios };
            } catch (error) {
                console.error(`Error loading local scenarios for ${quizName}:`, error);
                throw new Error(`Failed to load local scenarios for ${quizName}`);
            }
        }

        // Fallback: fetch from API as before
        try {
            const response = await fetch(`/api/quizzes/${quizName}/scenarios`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${localStorage.getItem('token')}`
                }
            });
            
            if (!response.ok) {
                throw new Error(`Failed to fetch scenarios: ${response.status}`);
            }
            
            const data = await response.json();
            return data;
        } catch (error) {
            console.error(`Error fetching ${quizName} scenarios:`, error);
            throw error;
        }
    }

    // Add resetUserPassword method
    async resetUserPassword(username, newPassword) {
        try {
            const response = await this.fetchWithAdminAuth(
                `${this.baseUrl}/admin/users/${username}/reset-password`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ password: newPassword })
                }
            );

            return response;
        } catch (error) {
            console.error('Failed to reset password:', error);
            throw error;
        }
    }

    // User password change method (requires old password)
    async changeUserPassword(oldPassword, newPassword) {
        try {
            const token = localStorage.getItem('token');
            if (!token) {
                throw new Error('Not authenticated');
            }

            const response = await fetch(`${this.baseUrl}/user/change-password`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ oldPassword, newPassword })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || 'Failed to change password');
            }

            return data;
        } catch (error) {
            console.error('Failed to change password:', error);
            throw error;
        }
    }

    async getUserData() {
        const username = localStorage.getItem('username');
        const cacheKey = `getUserData_${username}`;
        
        return this.deduplicatedRequest(cacheKey, async () => {
            try {
                console.log('Fetching user data from:', `${this.baseUrl}/users/data?includeQuizDetails=true`);
                
                const data = await this.fetchWithAuth(`${this.baseUrl}/users/data?includeQuizDetails=true`);
                console.log('User data response:', data);
                
                if (!data || !data.success || !data.data) {
                    console.error('User data response indicates failure:', data);
                    throw new Error(data?.message || 'Failed to get user data');
                }

                // Ensure quiz arrays are lowercase for consistent comparison
                const allowedQuizzes = (data.data.allowedQuizzes || []).map(quiz => quiz.toLowerCase());
                const hiddenQuizzes = (data.data.hiddenQuizzes || []).map(quiz => quiz.toLowerCase());

                console.log('User data from API:', {
                    username: data.data.username,
                    userType: data.data.userType,
                    allowedQuizzes,
                    hiddenQuizzes
                });

                return {
                    success: true,
                    data: {
                        username: data.data.username,
                        userType: data.data.userType || 'regular',
                        allowedQuizzes,
                        hiddenQuizzes,
                        quizResults: data.data.quizResults || [],
                        quizProgress: data.data.quizProgress || {},
                        quizCatalog: data.data.quizCatalog || null
                    }
                };
            } catch (error) {
                console.error('Error fetching user data:', error);
                
                // Add fallback behavior for development/testing
                if (window.location.hostname.includes('localhost') || 
                    window.location.hostname.includes('127.0.0.1')) {
                    console.warn('Using fallback user data for development');
                    return {
                        success: true,
                        data: {
                            username: 'test_user',
                            userType: 'regular',
                            allowedQuizzes: [],
                            hiddenQuizzes: [],
                            quizResults: [],
                            quizProgress: {}
                        }
                    };
                }
                
                throw error;
            }
        });
    }

    async getUserBadgesByAdmin(username) {
        try {
            console.log(`[Badges] Getting badges for user: ${username} at ${new Date().toISOString()}`);
            // Get fresh users data to avoid stale data issues - add timestamp to force fresh data
            const usersResponse = await this.getAllUsers();
            if (!usersResponse.success) {
                throw new Error('Failed to get users data');
            }
            // Find the specific user
            const user = usersResponse.data.find(u => u.username === username);
            if (!user) {
                throw new Error('User not found');
            }
            // Get quiz visibility info
            const allowedQuizzes = user.allowedQuizzes || [];
            const hiddenQuizzes = user.hiddenQuizzes || [];
            const quizProgress = user.quizProgress || {};
            const quizResults = user.quizResults || [];
            const allQuizzes = Object.values(DEFAULT_QUIZ_CATEGORIES).flat().map(q => q.toLowerCase());
            // Determine visible quizzes for this user
            let visibleQuizzes;
            if (allowedQuizzes.length > 0) {
                visibleQuizzes = allQuizzes.filter(q => allowedQuizzes.includes(q));
            } else {
                visibleQuizzes = allQuizzes.filter(q => !hiddenQuizzes.includes(q));
            }
            console.log(`[Badges] Processing ${visibleQuizzes.length} visible quizzes for user ${username}`);

            const passSettingsResponse = await this.getQuizPassSettings();
            const passSettings = passSettingsResponse?.data || { defaultPercentage: 70, quizPercentages: {} };
            
            // Generate badges for all visible quizzes
            const badges = visibleQuizzes.map(quizId => {
                const progress = quizProgress[quizId] || {};
                const normalizedQuizId = this.normalizeQuizName(quizId);
                const passPercentageForQuiz = typeof passSettings.quizPercentages?.[normalizedQuizId] === 'number'
                    ? passSettings.quizPercentages[normalizedQuizId]
                    : passSettings.defaultPercentage;
                
                // Also check quizResults for completed quizzes
                const quizResult = quizResults.find(result => result.quizName === quizId);
                
                console.log(`[Badges] Processing quiz ${quizId}:`, {
                    hasProgress: !!progress && Object.keys(progress).length > 0,
                    hasQuizResult: !!quizResult,
                    progressScore: progress.score,
                    resultScore: quizResult?.score,
                    progressQuestionsAnswered: progress.questionsAnswered,
                    resultQuestionsAnswered: quizResult?.questionsAnswered,
                    progressKeys: Object.keys(progress),
                    quizResultQuizName: quizResult?.quizName,
                    progressExperience: progress.experience
                });
                
                // Check if quiz is complete AND has achieved 70% or higher score
                let hasCompletedAllQuestions = false;
                let scorePercentage = 0;
                let completionDate = null;
                let isFromQuizResults = false;
                
                // First check quizResults (completed quizzes)
                if (quizResult) {
                    hasCompletedAllQuestions = quizResult.questionsAnswered >= 15;
                    scorePercentage = quizResult.score || 0;
                    completionDate = quizResult.completedAt;
                    isFromQuizResults = true;
                } else {
                    // Fallback to quizProgress
                    hasCompletedAllQuestions = progress && (
                        (progress.questionHistory && progress.questionHistory.length === 15) ||
                        (typeof progress.questionsAnswered === 'number' && progress.questionsAnswered >= 15)
                    );
                    
                    // Calculate score percentage from progress
                    if (progress.score !== undefined && typeof progress.score === 'number') {
                        scorePercentage = progress.score;
                    } else if (progress.questionHistory && progress.questionHistory.length > 0) {
                        const correctAnswers = progress.questionHistory.filter(q => q && q.timedOut !== true && q.selectedAnswer?.isTimeout !== true && q.isCorrect === true).length;
                        scorePercentage = (correctAnswers / progress.questionHistory.length) * 100;
                    } else if (progress.correctAnswers !== undefined && progress.totalQuestions !== undefined) {
                        scorePercentage = (progress.correctAnswers / progress.totalQuestions) * 100;
                    } else if (progress.experience !== undefined && hasCompletedAllQuestions) {
                        // Calculate score from experience value (like standard badges do)
                        // Experience ranges from -150 to +300, convert to 0-100% scale
                        // Formula: ((experience + 150) / 450) * 100
                        const normalizedExperience = Math.max(-150, Math.min(300, progress.experience));
                        scorePercentage = Math.max(0, Math.min(100, ((normalizedExperience + 150) / 450) * 100));
                    }
                    
                    completionDate = progress.lastUpdated || progress.completedAt;
                    isFromQuizResults = false;
                }
                
                // Badge is earned only if completed all questions AND achieved configured pass score
                const isCompleted = hasCompletedAllQuestions && scorePercentage >= passPercentageForQuiz;
                
                console.log(`[Badges] Quiz ${quizId} final result:`, {
                    isCompleted,
                    hasCompletedAllQuestions,
                    scorePercentage: Math.round(scorePercentage),
                    isFromQuizResults,
                    completionDate
                });
                
                return {
                    id: `quiz-${quizId}`,
                    name: this.formatQuizName(quizId) + ' Master',
                    description: `Complete the ${this.formatQuizName(quizId)} quiz with ${passPercentageForQuiz}%+ score`,
                    icon: 'fa-solid fa-check-circle',
                    earned: isCompleted,
                    completionDate: isCompleted ? (completionDate || new Date().toISOString()) : null,
                    quizId: quizId,
                    scorePercentage: Math.round(scorePercentage),
                    requiredPassPercentage: passPercentageForQuiz,
                    hasCompletedAllQuestions: hasCompletedAllQuestions,
                    isFromQuizResults: isFromQuizResults
                };
            });
            // Sort badges: earned first, then highest progress, then alphabetically
            badges.sort((a, b) => {
                // First sort by earned status (earned badges first)
                if (a.earned !== b.earned) {
                    return a.earned ? -1 : 1;
                }
                
                // Then sort by score percentage (highest first)
                if (a.scorePercentage !== b.scorePercentage) {
                    return b.scorePercentage - a.scorePercentage; // Descending order
                }
                
                // Finally, sort alphabetically by name
                return a.name.localeCompare(b.name);
            });
            const completedCount = badges.filter(badge => badge.earned).length;
            
            console.log(`[Badges] Final summary for ${username}:`, {
                totalBadges: badges.length,
                earnedCount: completedCount,
                earnedBadges: badges.filter(b => b.earned).map(b => ({ 
                    quiz: b.quizId, 
                    score: b.scorePercentage,
                    fromResults: b.isFromQuizResults 
                })),
                inProgressBadges: badges.filter(b => !b.earned && b.scorePercentage > 0).map(b => ({ 
                    quiz: b.quizId, 
                    score: b.scorePercentage,
                    completed: b.hasCompletedAllQuestions 
                }))
            });
            
            return {
                success: true,
                data: {
                    badges,
                    totalBadges: badges.length,
                    earnedCount: completedCount
                }
            };
        } catch (error) {
            console.error(`[Badges] Error getting badges for user ${username}:`, error);
            return {
                success: false,
                message: error.message || 'Failed to load badges',
                data: {
                    badges: [],
                    totalBadges: 0,
                    earnedCount: 0
                }
            };
        }
    }

    // Helper method to format quiz names (used by getUserBadgesByAdmin)
    formatQuizName(quizId) {
        if (!quizId) return '';
        
        // Special case for CMS Testing display name only
        if (quizId.toLowerCase() === 'cms-testing') {
            return 'CMS Testing (CRUD)';
        }
        
        return quizId
            .split(/[-_]/) // Split on either hyphen or underscore
            .map(word => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
    }

    async getQuizCatalog() {
        try {
            const userToken = localStorage.getItem('token');
            if (userToken) {
                try {
                    const userResponse = await this.fetchWithAuth(`${this.baseUrl}/users/settings/quiz-catalog`);
                    if (userResponse?.data) {
                        return {
                            success: true,
                            data: userResponse.data
                        };
                    }
                } catch (userError) {
                    console.warn('[QuizCatalog] User catalog fetch failed:', userError.message);
                }
            }

            const adminToken = localStorage.getItem('adminToken');
            if (adminToken) {
                try {
                    const adminResponse = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-catalog`);
                    if (adminResponse?.success && adminResponse.data) {
                        return {
                            success: true,
                            data: adminResponse.data
                        };
                    }
                } catch (adminError) {
                    console.warn('[QuizCatalog] Admin catalog fetch failed:', adminError.message);
                }
            }

            return {
                success: false,
                message: 'Failed to load quiz catalog',
                data: null
            };
        } catch (error) {
            console.error('[QuizCatalog] Failed to load quiz catalog:', error);
            return {
                success: false,
                message: error.message || 'Failed to load quiz catalog',
                data: null
            };
        }
    }

    async createQuizCatalogCategory(name) {
        return this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-catalog/categories`, {
            method: 'POST',
            body: JSON.stringify({ name })
        });
    }

    async updateQuizCatalogCategory(categoryId, updates) {
        return this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-catalog/categories/${encodeURIComponent(categoryId)}`, {
            method: 'PATCH',
            body: JSON.stringify(updates)
        });
    }

    async deleteQuizCatalogCategory(categoryId, moveQuizzesTo) {
        const payload = {};
        if (moveQuizzesTo) {
            payload.moveQuizzesTo = moveQuizzesTo;
        }
        return this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-catalog/categories/${encodeURIComponent(categoryId)}`, {
            method: 'DELETE',
            body: JSON.stringify(payload)
        });
    }

    async updateQuizCatalogPlacement(quizId, categoryId, index) {
        const payload = { categoryId };
        if (typeof index === 'number') {
            payload.index = index;
        }
        return this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-catalog/quizzes/${encodeURIComponent(quizId)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
        });
    }

    // Quiz timer settings methods
    async getQuizTimerSettings() {
        try {
            // Try admin API first (for admin users)
            try {
                const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-timer`);
                console.log('Raw admin timer settings response:', response);
                
                // If response is successful, return the admin data
                if (response && response.success && response.data) {
                    const settings = response.data;
                    console.log('Timer settings loaded from admin API:', settings);
                    
                    // Use defaultSeconds directly from admin API response
                    const defaultSeconds = typeof settings.defaultSeconds === 'number' ? settings.defaultSeconds : 60;
                    const quizTimers = settings.quizTimers || {};
                    
                    return {
                        success: true,
                        message: 'Timer settings loaded from admin API',
                        data: {
                            defaultSeconds: defaultSeconds,
                            quizTimers: quizTimers,
                            updatedAt: settings.updatedAt || new Date().toISOString()
                        }
                    };
                }
            } catch (adminApiError) {
                console.warn('Admin API failed, trying user API:', adminApiError.message);
                
                // Fall back to user API for regular users
                try {
                    const userResponse = await this.fetchWithAuth(`${this.baseUrl}/users/settings/quiz-timer`);
                    console.log('Raw user timer settings response:', userResponse);
                    
                    if (userResponse && userResponse.success && userResponse.data) {
                        const settings = userResponse.data;
                        console.log('Timer settings loaded from user API:', settings);
                        
                        const defaultSeconds = typeof settings.defaultSeconds === 'number' ? settings.defaultSeconds : 60;
                        const quizTimers = settings.quizTimers || {};
                        
                        return {
                            success: true,
                            message: 'Timer settings loaded from user API',
                            data: {
                                defaultSeconds: defaultSeconds,
                                quizTimers: quizTimers,
                                updatedAt: settings.updatedAt || new Date().toISOString()
                            }
                        };
                    }
                } catch (userApiError) {
                    console.warn('User API also failed:', userApiError.message);
                }
            }
            
            // If both APIs fail, return clean defaults with success=true to prevent 30s fallback
            console.log('Both admin and user APIs failed, using clean defaults');
            
            const defaultSeconds = 60;
            const quizTimers = {};
            
            return {
                success: true, // This prevents the 30s fallback!
                message: 'Using default timer settings - API unavailable',
                data: {
                    defaultSeconds: defaultSeconds,
                    quizTimers: quizTimers,
                    updatedAt: new Date().toISOString()
                }
            };
        } catch (error) {
            console.error('Failed to fetch quiz timer settings:', error);
            
            // Return safe defaults with success=true
            return {
                success: true,
                message: 'Using default timer settings - error occurred',
                data: {
                    defaultSeconds: 60,
                    quizTimers: {},
                    updatedAt: new Date().toISOString()
                }
            };
        }
    }
    
    async updateQuizTimerSettings(defaultSeconds, quizTimers = {}) {
        try {
            // Validate input for default timer (allow 0 to disable the timer)
            const defaultValue = Number(defaultSeconds);
            console.log(`Updating timer settings with value: ${defaultValue}, type: ${typeof defaultValue}`);
            
            if (isNaN(defaultValue) || defaultValue < 0 || defaultValue > 300) {
                throw new Error('Timer value must be between 0 and 300 seconds');
            }
            
            // Validate per-quiz timer values
            const validatedQuizTimers = {};
            for (const [quizName, seconds] of Object.entries(quizTimers)) {
                const value = Number(seconds);
                if (!isNaN(value) && value >= 0 && value <= 300) {
                    validatedQuizTimers[quizName] = value;
                } else {
                    console.warn(`Invalid timer value for quiz ${quizName}: ${seconds}. Skipping.`);
                }
            }
            
            try {
                // Use consistent property naming (defaultSeconds)
                console.log('Sending to API with defaultSeconds format:', {
                    defaultSeconds: defaultValue
                });
                
                const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-timer`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        defaultSeconds: defaultValue,
                        quizTimers: validatedQuizTimers
                    })
                });
                
                // If successful, do NOT update localStorage to prevent future pollution
                if (response.success) {
                    console.log('Timer settings saved to API successfully:', response.data);
                    
                    // Return in our application's expected format
                    return {
                        success: true,
                        message: response.message || 'Timer settings updated successfully',
                        data: {
                            defaultSeconds: defaultValue,
                            quizTimers: validatedQuizTimers
                        }
                    };
                }
                
                return response;
            } catch (apiError) {
                console.error('Failed to save timer settings to API:', apiError);
                
                // NO FALLBACK TO LOCALSTORAGE - Fail explicitly
                return {
                    success: false,
                    message: 'Failed to save timer settings to API',
                    error: apiError.message,
                    data: null
                };
            }
        } catch (error) {
            console.error('Failed to update quiz timer settings:', error);
            return {
                success: false,
                message: error.message || 'Failed to update timer settings',
                error: error
            };
        }
    }
    
    async getQuizTimerValue(quizName) {
        try {
            // Get all timer settings
            const response = await this.getQuizTimerSettings();
            console.log(`[Timer] Retrieved timer settings for ${quizName}:`, response);
            
            if (response.success && response.data) {
                const { defaultSeconds, quizTimers } = response.data;
                
                // Check if this quiz has a specific timer setting
                if (quizTimers && quizName && quizTimers[quizName] !== undefined) {
                    const quizSpecificTimer = Number(quizTimers[quizName]);
                    console.log(`[Timer] Using SPECIFIC timer for ${quizName}: ${quizSpecificTimer} seconds (overriding default ${defaultSeconds})`);
                    return quizSpecificTimer;
                }
                
                // Otherwise return the default
                const defaultTimer = Number(defaultSeconds);
                console.log(`[Timer] Using DEFAULT timer for ${quizName}: ${defaultTimer} seconds (no specific override)`);
                return defaultTimer;
            }
            
            // NO FALLBACK TO LOCALSTORAGE - Use clean defaults only
            console.log(`[Timer] API response invalid for ${quizName}, using clean default: 60 seconds`);
            return 60;
        } catch (error) {
            console.error(`Failed to get timer value for quiz ${quizName}:`, error);
            return 60; // Default fallback
        }
    }
    
    async updateSingleQuizTimer(quizName, seconds) {
        try {
            // Validate input
            const value = Number(seconds);
            if (isNaN(value) || value < 0 || value > 300) {
                throw new Error('Timer value must be between 0 and 300 seconds');
            }
            
            console.log(`[DEBUG] Setting timer for quiz: "${quizName}" to ${value} seconds`);
            console.log(`[DEBUG] Original quiz name: "${quizName}"`);
            
            // Normalize the quiz name for consistency
            const normalizedQuizName = this.normalizeQuizName(quizName);
            console.log(`[DEBUG] Normalized quiz name: "${normalizedQuizName}"`);
            
            // Get current settings first
            const settings = await this.getQuizTimerSettings();
            if (!settings.success) {
                throw new Error('Failed to load current timer settings');
            }
            
            console.log(`[DEBUG] Current settings:`, settings.data);
            
            // Update the quizTimers object with new value - use normalized name
            const quizTimers = {...(settings.data.quizTimers || {})};
            quizTimers[normalizedQuizName] = value;
            
            console.log(`[DEBUG] Updated quizTimers object:`, quizTimers);
            
            // Update localStorage immediately for faster UI response
            localStorage.setItem('perQuizTimerSettings', JSON.stringify(quizTimers));
            
            // Send to API with the format it expects
            try {
                const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-timer`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        defaultSeconds: settings.data.defaultSeconds, // Keep the default as is
                        quizTimers: quizTimers
                    })
                });
                
                if (response.success) {
                    console.log('Timer settings saved to API:', response.data);
                    
                    // Update localStorage with the latest settings from the API
                    const responseData = response.data;
                    
                    // Handle mapping between secondsPerQuestion and defaultSeconds
                    const defaultSeconds = typeof responseData.defaultSeconds === 'number' ? 
                        responseData.defaultSeconds : 
                        (typeof responseData.secondsPerQuestion === 'number' ? 
                            responseData.secondsPerQuestion : settings.data.defaultSeconds);
                    
                    localStorage.setItem('quizTimerValue', defaultSeconds.toString());
                    localStorage.setItem('perQuizTimerSettings', JSON.stringify(responseData.quizTimers || quizTimers));
                    
                    return {
                        success: true,
                        message: 'Timer setting saved successfully',
                        data: {
                            defaultSeconds: defaultSeconds,
                            quizTimers: responseData.quizTimers || quizTimers
                        }
                    };
                }
                
                throw new Error(response.message || 'Failed to save timer settings to API');
            } catch (apiError) {
                console.error('Error saving to API:', apiError);
                
                // NO FALLBACK TO LOCALSTORAGE - Fail explicitly
                return {
                    success: false,
                    message: 'Failed to save timer setting to API',
                    error: apiError.message,
                    data: null
                };
            }
        } catch (error) {
            console.error(`Failed to update timer for ${quizName}:`, error);
            return {
                success: false,
                message: error.message || `Failed to update timer for ${quizName}`,
                error: error
            };
        }
    }
    
    async resetQuizTimer(quizName) {
        try {
            if (!quizName) {
                throw new Error('Quiz name is required');
            }
            
            console.log(`Resetting timer for ${quizName} to default value`);
            
            // Get current settings first
            const settings = await this.getQuizTimerSettings();
            if (!settings.success) {
                throw new Error('Failed to load current timer settings');
            }
            
            // Create a copy of the current quiz timers
            const quizTimers = {...(settings.data.quizTimers || {})};
            
            // Delete the specified quiz from the timers object
            if (quizTimers[quizName] !== undefined) {
                delete quizTimers[quizName];
                console.log(`Deleted timer setting for ${quizName}`);
            } else {
                console.log(`No specific timer setting found for ${quizName}`);
            }
                
            // DO NOT update localStorage to prevent pollution
                
            // Send to API with the format it expects
                try {
                    const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-timer`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                        defaultSeconds: settings.data.defaultSeconds, // Keep the default as is
                        quizTimers: quizTimers
                        })
                    });
                    
                    if (response.success) {
                    console.log('Timer settings saved to API:', response.data);
                    
                    // DO NOT update localStorage with the latest settings to prevent pollution
                    const responseData = response.data;
                    const defaultSeconds = responseData.defaultSeconds || settings.data.defaultSeconds;
                        
                        return {
                            success: true,
                        message: `Timer for ${quizName} reset to default`,
                            data: {
                                defaultSeconds: defaultSeconds,
                            quizTimers: responseData.quizTimers || quizTimers
                            }
                        };
                    }
                    
                throw new Error(response.message || 'Failed to save timer settings to API');
                } catch (apiError) {
                console.error('Error saving to API:', apiError);
                    
                    return {
                        success: false,
                    message: `Failed to reset timer for ${quizName} - API error`,
                        error: apiError.message,
                        data: null
                    };
            }
        } catch (error) {
            console.error('Failed to reset quiz timer:', error);
            return {
                success: false,
                message: error.message || 'Failed to reset quiz timer',
                error: error
            };
        }
    }

    // Quiz pass settings methods
    async getQuizPassSettings() {
        const defaults = {
            defaultPercentage: 70,
            quizPercentages: {},
            updatedAt: new Date().toISOString()
        };

        try {
            // Try admin endpoint first
            try {
                const adminResponse = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-pass`);
                if (adminResponse?.success && adminResponse.data) {
                    return {
                        success: true,
                        data: {
                            defaultPercentage: typeof adminResponse.data.defaultPercentage === 'number'
                                ? adminResponse.data.defaultPercentage
                                : 70,
                            quizPercentages: adminResponse.data.quizPercentages || {},
                            updatedAt: adminResponse.data.updatedAt || new Date().toISOString()
                        }
                    };
                }
            } catch (adminError) {
                console.warn('[API] Admin pass settings fetch failed, trying user/public endpoints:', adminError.message);
            }

            // Try user endpoint
            try {
                const userResponse = await this.fetchWithAuth(`${this.baseUrl}/users/settings/quiz-pass`);
                if (userResponse?.success && userResponse.data) {
                    return {
                        success: true,
                        data: {
                            defaultPercentage: typeof userResponse.data.defaultPercentage === 'number'
                                ? userResponse.data.defaultPercentage
                                : 70,
                            quizPercentages: userResponse.data.quizPercentages || {},
                            updatedAt: userResponse.data.updatedAt || new Date().toISOString()
                        }
                    };
                }
            } catch (userError) {
                console.warn('[API] User pass settings fetch failed, trying public endpoint:', userError.message);
            }

            // Try public endpoint
            try {
                const response = await fetch(`${this.baseUrl}/admin/settings/quiz-pass`, {
                    method: 'GET',
                    headers: { 'Accept': 'application/json' }
                });
                if (response.ok) {
                    const data = await response.json();
                    if (data?.success && data.data) {
                        return {
                            success: true,
                            data: {
                                defaultPercentage: typeof data.data.defaultPercentage === 'number'
                                    ? data.data.defaultPercentage
                                    : 70,
                                quizPercentages: data.data.quizPercentages || {},
                                updatedAt: data.data.updatedAt || new Date().toISOString()
                            }
                        };
                    }
                }
            } catch (publicError) {
                console.warn('[API] Public pass settings fetch failed:', publicError.message);
            }

            return { success: true, data: defaults, source: 'defaults' };
        } catch (error) {
            console.error('[API] Failed to fetch quiz pass settings:', error);
            return { success: true, data: defaults, source: 'defaults' };
        }
    }

    async updateQuizPassSettings(defaultPercentage, quizPercentages = {}) {
        const defaultValue = Number(defaultPercentage);
        if (!Number.isFinite(defaultValue) || defaultValue < 0 || defaultValue > 100) {
            throw new Error('Default pass percentage must be between 0 and 100');
        }

        const validatedQuizPercentages = {};
        for (const [quizName, percentage] of Object.entries(quizPercentages || {})) {
            const value = Number(percentage);
            if (Number.isFinite(value) && value >= 0 && value <= 100) {
                validatedQuizPercentages[this.normalizeQuizName(quizName)] = value;
            }
        }

        const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-pass`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                defaultPercentage: defaultValue,
                quizPercentages: validatedQuizPercentages
            })
        });

        return response;
    }

    async updateSingleQuizPassPercentage(quizName, percentage) {
        const normalizedQuizName = this.normalizeQuizName(quizName);
        const value = Number(percentage);
        if (!Number.isFinite(value) || value < 0 || value > 100) {
            throw new Error('Pass percentage must be between 0 and 100');
        }

        const settingsResponse = await this.getQuizPassSettings();
        if (!settingsResponse.success || !settingsResponse.data) {
            throw new Error('Failed to load current pass settings');
        }

        const quizPercentages = { ...(settingsResponse.data.quizPercentages || {}) };
        quizPercentages[normalizedQuizName] = value;

        return this.updateQuizPassSettings(settingsResponse.data.defaultPercentage, quizPercentages);
    }

    async resetQuizPassPercentage(quizName) {
        const normalizedQuizName = this.normalizeQuizName(quizName);

        const settingsResponse = await this.getQuizPassSettings();
        if (!settingsResponse.success || !settingsResponse.data) {
            throw new Error('Failed to load current pass settings');
        }

        const quizPercentages = { ...(settingsResponse.data.quizPercentages || {}) };
        delete quizPercentages[normalizedQuizName];

        return this.updateQuizPassSettings(settingsResponse.data.defaultPercentage, quizPercentages);
    }

    async getQuizPassPercentage(quizName) {
        const settingsResponse = await this.getQuizPassSettings();
        const settings = settingsResponse?.data || { defaultPercentage: 70, quizPercentages: {} };
        const normalizedQuizName = this.normalizeQuizName(quizName);
        const quizSpecific = settings.quizPercentages?.[normalizedQuizName];
        if (typeof quizSpecific === 'number' && Number.isFinite(quizSpecific)) {
            return quizSpecific;
        }
        return typeof settings.defaultPercentage === 'number' ? settings.defaultPercentage : 70;
    }

    // Schedule-related methods
    
    async getScheduledResets() {
        try {
            console.log('Fetching scheduled resets from API');
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/schedules`);
            
            if (response.success) {
                // Validate and process the schedules data
                const schedules = Array.isArray(response.data) ? response.data.map(schedule => ({
                    id: schedule._id || schedule.id,
                    username: schedule.username || '',
                    quizName: schedule.quizName || '',
                    resetDateTime: schedule.resetDateTime || new Date().toISOString(),
                    timezoneOffset: schedule.timezoneOffset || 0,
                    createdAt: schedule.createdAt || new Date().toISOString()
                })) : [];
                
                console.log('Successfully fetched scheduled resets from API:', schedules);
                return {
                    success: true,
                    data: schedules
                };
            } else {
                throw new Error(response.message || 'Failed to fetch scheduled resets');
            }
        } catch (error) {
            console.error('Error fetching scheduled resets:', error);
            
            // Try to get from localStorage as fallback
            try {
                const schedulesJson = localStorage.getItem('scheduledResets');
                if (schedulesJson) {
                    const schedules = JSON.parse(schedulesJson);
                    console.log('Using localStorage fallback for schedules:', schedules);
                    return {
                        success: true,
                        fallback: true,
                        data: schedules
                    };
                }
            } catch (localError) {
                console.warn('Error reading from localStorage:', localError);
            }
            
            throw error;
        }
    }


    async createScheduledReset(username, quizName, resetDateTime) {
        try {
            // Validate inputs
            if (!username || !quizName || !resetDateTime) {
                throw new Error('Missing required fields: username, quizName, and resetDateTime are required');
            }

            // Treat the selected time as UTC by appending 'Z'
            const resetDateTimeUTC = resetDateTime + 'Z'; // e.g., "2025-06-26T11:36:00Z"
            const timezoneOffsetMinutes = 0; // Since we're treating it as UTC

            console.log(`Creating scheduled reset (treating selected time as UTC):\n    Time sent: ${resetDateTimeUTC}\n    Timezone offset: ${timezoneOffsetMinutes} minutes`);

            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/schedules`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    username,
                    quizName,
                    resetDateTime: resetDateTimeUTC,
                    timezoneOffset: timezoneOffsetMinutes
                })
            });
            
            if (response.success) {
                console.log('Successfully created scheduled reset through API:', response);
                
                // Also save to localStorage as a backup/fallback
                try {
                    const schedulesJson = localStorage.getItem('scheduledResets');
                    const schedules = schedulesJson ? JSON.parse(schedulesJson) : [];
                    
                    // Only add if not already present (check for matching username, quiz, and datetime)
                    const exists = schedules.some(s => 
                        s.username === username && 
                        s.quizName === quizName && 
                        s.resetDateTime === resetDateTime
                    );
                    
                    if (!exists) {
                        const newSchedule = {
                            id: response.data._id || response.data.id || Date.now().toString(),
                            username,
                            quizName,
                            resetDateTime: resetDateTimeUTC, // Store the UTC time in localStorage
                            timezoneOffset: timezoneOffsetMinutes,
                            createdAt: new Date().toISOString()
                        };
                        
                        schedules.push(newSchedule);
                        localStorage.setItem('scheduledResets', JSON.stringify(schedules));
                    }
                } catch (localError) {
                    console.warn('Error saving to localStorage:', localError);
                }
                
                return response;
            } else {
                throw new Error(response.message || 'Failed to create scheduled reset');
            }
        } catch (error) {
            console.error('Error creating scheduled reset:', error);
            throw error;
        }
    }
    
    async cancelScheduledReset(scheduleId) {
        try {
            if (!scheduleId) {
                throw new Error('Schedule ID is required');
            }

            console.log(`Cancelling scheduled reset with ID: ${scheduleId}`);
            
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/schedules/${scheduleId}`, {
                method: 'DELETE'
            });
            
            if (response.success) {
                console.log('Successfully cancelled scheduled reset through API:', response);
                
                // Also remove from localStorage
                try {
                    const schedulesJson = localStorage.getItem('scheduledResets');
                    if (schedulesJson) {
                        const schedules = JSON.parse(schedulesJson);
                        const updatedSchedules = schedules.filter(s => s.id !== scheduleId);
                        localStorage.setItem('scheduledResets', JSON.stringify(updatedSchedules));
                    }
                } catch (localError) {
                    console.warn('Error updating localStorage after cancellation:', localError);
                }
                
                return response;
            } else {
                throw new Error(response.message || 'Failed to cancel scheduled reset');
            }
        } catch (error) {
            console.error('Error cancelling scheduled reset:', error);
            
            // Use localStorage as fallback with validation
            console.warn('Using localStorage fallback for cancelling scheduled reset');
            try {
                const schedulesJson = localStorage.getItem('scheduledResets');
                if (!schedulesJson) {
                    return {
                        success: false,
                        fallback: true,
                        message: 'No scheduled resets found in localStorage'
                    };
                }
                
                const schedules = JSON.parse(schedulesJson);
                const scheduleToCancel = schedules.find(s => s.id === scheduleId);
                
                if (!scheduleToCancel) {
                    return {
                        success: false,
                        fallback: true,
                        message: 'Scheduled reset not found in localStorage'
                    };
                }
                
                const updatedSchedules = schedules.filter(s => s.id !== scheduleId);
                localStorage.setItem('scheduledResets', JSON.stringify(updatedSchedules));
                
                return {
                    success: true,
                    fallback: true,
                    message: 'Scheduled reset cancelled in localStorage (API not available)',
                    data: scheduleToCancel
                };
            } catch (localError) {
                console.error('Error cancelling scheduled reset in localStorage:', localError);
                throw error;
            }
        }
    }
    
    async checkAndProcessScheduledResets() {
        // DEPRECATED: Scheduled resets are now handled by the admin dashboard countdown system
        // This method is kept for compatibility but no longer processes resets
        console.log('[DEPRECATED] checkAndProcessScheduledResets: Scheduled resets now handled by admin dashboard countdown system');
        return { success: true, processed: 0, total: 0, message: 'Handled by dashboard countdown system' };
    }

    // Guide settings methods
    async getGuideSettings() {
        try {
            console.log('[API] Fetching all guide settings');
            
            // Try API first
            try {
                const response = await this.fetchWithAuth(`${this.baseUrl}/guide-settings`, {
                    method: 'GET',
                    headers: {
                        'Accept': 'application/json'
                    }
                });
                
                if (response.success) {
                    console.log('[API] Successfully fetched guide settings from API:', response.data);
                    
                    // Save to localStorage for backup
                    try {
                        localStorage.setItem('guideSettings', JSON.stringify(response.data || {}));
                        console.log('[API] Saved guide settings to localStorage');
                    } catch (e) {
                        console.warn('[API] Error saving guide settings to localStorage:', e);
                    }
                    
                    return response;
                }
            } catch (apiError) {
                console.warn(`[API] Error fetching guide settings from API:`, apiError);
            }
            
            // Try localStorage as fallback
            try {
                const settingsJson = localStorage.getItem('guideSettings');
                if (settingsJson) {
                    const settings = JSON.parse(settingsJson);
                    console.log(`[API] Using localStorage fallback for guide settings`);
                    return {
                        success: true,
                        data: settings,
                        source: 'localStorage-fallback'
                    };
                }
            } catch (e) {
                console.warn(`[API] Error checking localStorage for guide settings:`, e);
            }
            
            // Return empty settings if all else fails
            return {
                success: true,
                data: {},
                source: 'default'
            };
        } catch (error) {
            console.error('[API] Error in getGuideSettings:', error);
            return {
                success: true,
                data: {},
                source: 'error-fallback'
            };
        }
    }
    
    // Debug method to log all guide settings stored in localStorage
    debugLogGuideSettings() {
        try {
            const settingsJson = localStorage.getItem('guideSettings');
            if (settingsJson) {
                const settings = JSON.parse(settingsJson);
                console.log('[API] === GUIDE SETTINGS DEBUG ===');
                console.log('[API] All guide settings in localStorage:', settings);
                
                // Log each individual quiz guide
                if (settings && typeof settings === 'object') {
                    console.log('[API] Individual quiz guides:');
                    for (const [quizName, guideSetting] of Object.entries(settings)) {
                        console.log(`[API] - ${quizName}: url=${guideSetting.url}, enabled=${guideSetting.enabled}`);
                    }
                } else {
                    console.log('[API] No valid guide settings found in localStorage');
                }
                console.log('[API] === END GUIDE SETTINGS DEBUG ===');
            } else {
                console.log('[API] No guide settings found in localStorage');
            }
        } catch (e) {
            console.error('[API] Error logging guide settings:', e);
        }
    }

    async saveGuideSetting(quizName, url, enabled) {
        try {
            // Verify admin authentication first
            const authCheck = await this.verifyAdminToken();
            if (!authCheck.success) {
                console.error('Admin authentication failed when saving guide settings');
                throw new Error('Authentication failed. Please log in again.');
            }

            // Normalize quiz name using the proper method
            const normalizedQuiz = this.normalizeQuizName(quizName);
            const sanitizedUrl = url.trim();
            
            // Validate URL if provided
            if (sanitizedUrl && !sanitizedUrl.match(/^https?:\/\/.+/)) {
                throw new Error('Invalid URL format. Must start with http:// or https://');
            }
            
            console.log(`[API] Saving guide setting for ${normalizedQuiz} (from ${quizName}): url=${sanitizedUrl}, enabled=${Boolean(enabled)}`);
            
            // API call
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/guide-settings/${normalizedQuiz}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ 
                    url: sanitizedUrl, 
                    enabled: Boolean(enabled) 
                })
            });
            
            // Check response explicitly to ensure we got a valid response
            if (!response || !response.success) {
                const errorMsg = response?.message || 'Failed to save guide settings';
                console.error(`[API] Error saving guide setting: ${errorMsg}`);
                throw new Error(errorMsg);
            }
            
            console.log(`[API] Successfully saved guide setting for ${normalizedQuiz}`);
            
            // Update localStorage with the new settings
            try {
                const existingSettingsJson = localStorage.getItem('guideSettings');
                const existingSettings = existingSettingsJson ? JSON.parse(existingSettingsJson) : {};
                
                const updatedSettings = {
                    ...existingSettings,
                    [normalizedQuiz]: { url: sanitizedUrl, enabled: Boolean(enabled) }
                };
                
                localStorage.setItem('guideSettings', JSON.stringify(updatedSettings));
                console.log('[API] Updated guide settings in localStorage');
            } catch (storageError) {
                console.warn('[API] Failed to update localStorage:', storageError);
            }
            
            return {
                success: true,
                data: response.data || { [normalizedQuiz]: { url: sanitizedUrl, enabled: Boolean(enabled) } }
            };
        } catch (error) {
            console.error('[API] Error saving guide setting:', error);
            throw error;
        }
    }

    /**
     * Get quiz configuration settings
     */
    async getQuizConfiguration() {
        try {
            console.log('[API] Fetching quiz configuration settings from API (no cache)');
            
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-configuration`, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json'
                }
            });
            
            if (response.success) {
                console.log('[API] Successfully fetched quiz configuration:', response.data);
                
                return response;
            } else {
                throw new Error(response.message || 'Failed to fetch quiz configuration');
            }
        } catch (error) {
            console.error('[API] Error fetching quiz configuration:', error);
            
            // Try to get from localStorage as fallback
            try {
                const cached = localStorage.getItem('quizConfiguration');
                if (cached) {
                    console.log('[API] Using cached quiz configuration');
                    return {
                        success: true,
                        data: JSON.parse(cached),
                        source: 'cache'
                    };
                }
            } catch (e) {
                console.warn('[API] Failed to read cached quiz configuration:', e);
            }
            
            // Return defaults
            return {
                success: true,
                data: {
                    showEndResults: true,
                    showQuestionFeedback: true,
                    showIndexStatus: true,
                    showIndexPassThreshold: true
                },
                source: 'defaults'
            };
        }
    }

    /**
     * Save quiz configuration settings
     */
    async saveQuizConfiguration(showEndResults, showQuestionFeedback, showIndexStatus, showIndexPassThreshold) {
        try {
            console.log('[API] Starting quiz configuration save process...');
            
            // Verify admin authentication
            const authCheck = await this.verifyAdminToken();
            console.log('[API] Auth check result:', authCheck);
            if (!authCheck.success) {
                throw new Error('Authentication failed. Please log in again.');
            }
            
            console.log('[API] Saving quiz configuration:', {
                showEndResults,
                showQuestionFeedback,
                showIndexStatus,
                showIndexPassThreshold
            });
            
            const requestBody = {
                showEndResults,
                showQuestionFeedback,
                showIndexStatus,
                showIndexPassThreshold
            };
            console.log('[API] Request body:', requestBody);
            
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/settings/quiz-configuration`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            });
            
            console.log('[API] Raw response from server:', response);
            
            if (response.success) {
                console.log('[API] Quiz configuration saved successfully');
                
                // Update localStorage
                try {
                    localStorage.setItem('quizConfiguration', JSON.stringify(response.data || {}));
                    console.log('[API] Updated localStorage with new configuration');
                } catch (e) {
                    console.warn('[API] Failed to save quiz configuration to localStorage:', e);
                }
                
                return response;
            } else {
                console.error('[API] Server returned error:', response);
                throw new Error(response.message || 'Failed to save quiz configuration');
            }
        } catch (error) {
            console.error('[API] Error saving quiz configuration:', error);
            throw error;
        }
    }

    /**
     * Get quiz configuration for quiz pages (public endpoint, no auth required)
     */
    async getPublicQuizConfiguration() {
        try {
            console.log('[API] Fetching public quiz configuration');
            
            // Try localStorage first for faster loading
            try {
                const cached = localStorage.getItem('quizConfiguration');
                if (cached) {
                    const config = JSON.parse(cached);
                    console.log('[API] Using cached quiz configuration:', config);
                    return {
                        success: true,
                        data: config,
                        source: 'cache'
                    };
                }
            } catch (e) {
                console.warn('[API] Failed to read cached quiz configuration:', e);
            }
            
            // Try to fetch from API with a timeout
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout
            
            try {
                const response = await fetch(`${this.baseUrl}/admin/settings/quiz-configuration`, {
                    method: 'GET',
                    headers: {
                        'Accept': 'application/json'
                    },
                    signal: controller.signal
                });
                
                clearTimeout(timeoutId);
                
                if (!response.ok) {
                    console.warn(`[API] HTTP ${response.status} when fetching quiz configuration`);
                    throw new Error(`HTTP ${response.status}`);
                }
                
                const data = await response.json();
                console.log('[API] Raw quiz configuration response:', data);
                
                if (data.success) {
                    // Cache it
                    try {
                        localStorage.setItem('quizConfiguration', JSON.stringify(data.data || {}));
                        console.log('[API] Cached quiz configuration');
                    } catch (e) {
                        console.warn('[API] Failed to cache quiz configuration:', e);
                    }
                    
                    return data;
                }
                
                throw new Error(data.message || 'Failed to fetch configuration');
            } catch (fetchError) {
                clearTimeout(timeoutId);
                console.warn('[API] Failed to fetch from API, using defaults:', fetchError);
                throw fetchError;
            }
        } catch (error) {
            console.warn('[API] Error fetching public quiz configuration:', error);
            
            // Return defaults
            const defaults = {
                showEndResults: true,
                showQuestionFeedback: true,
                showIndexStatus: true,
                showIndexPassThreshold: true
            };
            console.log('[API] Returning default configuration:', defaults);
            return {
                success: true,
                data: defaults,
                source: 'defaults'
            };
        }
    }

    sanitizeGuideUrl(url) {
        if (typeof url !== 'string') {
            return '';
        }
        return url.trim().replace(/\?+$/, '');
    }

    sanitizeGuideSettings(settings) {
        if (!settings || typeof settings !== 'object') {
            return {};
        }

        return Object.fromEntries(
            Object.entries(settings).map(([quizName, setting]) => {
                if (!setting || typeof setting !== 'object') {
                    return [quizName, setting];
                }

                return [quizName, {
                    ...setting,
                    url: typeof setting.url === 'string' ? this.sanitizeGuideUrl(setting.url) : setting.url
                }];
            })
        );
    }

    // Guide settings methods for quiz UI
    async fetchGuideSettings(quizName) {
        const cacheKey = `fetchGuideSettings_${quizName || 'all'}`;
        
        return this.deduplicatedRequest(cacheKey, async () => {
            console.log(`[API] Fetching guide settings${quizName ? ` for quiz: ${quizName}` : ''}`);
            
            try {
            // Create a shorter timeout for guide settings
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout
            
            try {
                // Use the public endpoint that doesn't require authentication
                const response = await fetch(`${this.baseUrl}/public/guide-settings`, {
                    method: 'GET',
                    headers: {
                        'Accept': 'application/json'
                    },
                    signal: controller.signal
                });
                
                // Clear timeout since request completed
                clearTimeout(timeoutId);
                
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }
                
                const data = await response.json();
                console.log('[API] Raw guide settings response:', data);
                
                if (data && data.success) {
                    // Log detailed guide settings information
                    console.log('[API] Guide settings response details:', {
                        success: data.success,
                        hasData: !!data.data,
                        dataType: typeof data.data,
                        numSettings: Object.keys(data.data || {}).length,
                        settings: data.data
                    });
                    
                    // Validate each guide setting (reduced logging)
                    if (data.data && typeof data.data === 'object') {
                        const validSettings = Object.entries(data.data).filter(([quiz, setting]) => 
                            setting?.url && setting?.enabled
                        );
                        // console.log(`[API] Found ${validSettings.length} valid guide settings out of ${Object.keys(data.data).length} total`);
                    }
                    
                    const sanitizedSettings = this.sanitizeGuideSettings(data.data || {});

                    // Save to localStorage for backup (if possible)
                    try {
                        localStorage.setItem('guideSettings', JSON.stringify(sanitizedSettings));
                        console.log('[API] Saved guide settings to localStorage');
                    } catch (e) {
                        console.warn('[API] Error saving guide settings to localStorage (possibly incognito mode):', e);
                    }
                    
                    return {
                        success: true,
                        data: sanitizedSettings
                    };
                }
                
                throw new Error(data?.message || 'Failed to fetch guide settings');
            } catch (apiError) {
                // Clear timeout in case of error
                clearTimeout(timeoutId);
                
                console.warn('[API] Failed to fetch guide settings from API:', apiError);
                
                // Try localStorage fallback
                try {
                    const settingsJson = localStorage.getItem('guideSettings');
                    if (settingsJson) {
                        const settings = this.sanitizeGuideSettings(JSON.parse(settingsJson));
                        console.log('[API] Using localStorage fallback for guide settings');
                        return {
                            success: true,
                            data: settings,
                            source: 'localStorage'
                        };
                    }
                } catch (e) {
                    console.warn('[API] Error reading from localStorage:', e);
                }
                
                // Return empty settings if all fallbacks fail
                console.log('[API] All fallbacks failed, returning empty guide settings');
                return {
                    success: true,
                    data: {},
                    source: 'default'
                };
            }
        } catch (error) {
            console.error('[API] Error fetching guide settings:', error);
            return {
                success: true,
                data: {},
                source: 'error-fallback'
            };
        }
        });
    }

    // Auto-reset settings methods
    async getAutoResetSettings() {
        try {
            console.log('Fetching auto-reset settings from API');
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/auto-resets`);
            
            if (response.success) {
                console.log('Successfully fetched auto-reset settings from API:', response.data);
                return {
                    success: true,
                    data: response.data
                };
            } else {
                throw new Error(response.message || 'Failed to fetch auto-reset settings');
            }
        } catch (error) {
            console.error('Error fetching auto-reset settings:', error);
            return {
                success: false,
                message: error.message
            };
        }
    }

    async saveAutoResetSetting(quizName, resetPeriod, enabled = true, nextResetTime = null) {
        try {
            if (!quizName || resetPeriod === undefined) {
                throw new Error('Missing required fields: quizName and resetPeriod are required');
            }

            console.log(`Saving auto-reset setting for ${quizName} with period ${resetPeriod} minutes${nextResetTime ? `, next reset at ${nextResetTime}` : ''}`);
            
            const data = {
                quizName,
                resetPeriod,
                enabled
            };
            
            // Add nextResetTime if provided
            if (nextResetTime) {
                data.nextResetTime = nextResetTime;
            }
            
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/auto-resets`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(data)
            });
            
            if (response.success) {
                console.log('Successfully saved auto-reset setting through API:', response);
                return response;
            } else {
                throw new Error(response.message || 'Failed to save auto-reset setting');
            }
        } catch (error) {
            console.error('Error saving auto-reset setting:', error);
            return {
                success: false,
                message: error.message
            };
        }
    }

    async deleteAutoResetSetting(quizName) {
        try {
            console.log(`Deleting auto-reset setting for quiz: ${quizName}`);
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/auto-resets/${encodeURIComponent(quizName)}`, {
                method: 'DELETE'
            });
            
            if (response.success) {
                console.log('Successfully deleted auto-reset setting:', response);
                return response;
            } else {
                throw new Error(response.message || 'Failed to delete auto-reset setting');
            }
        } catch (error) {
            console.error('Error deleting auto-reset setting:', error);
            return { success: false, message: error.message };
        }
    }

    async getCompletedUsers(quizName) {
        try {
            console.log(`Getting completed users for quiz: ${quizName}`);
            const response = await fetch(`${this.baseUrl}/admin/completed-users/${encodeURIComponent(quizName)}`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${this.token}`
                }
            });
            const data = await response.json();
            return { success: response.ok, data, message: data.message };
        } catch (error) {
            console.error('Error getting completed users:', error);
            return { success: false, message: error.message };
        }
    }

    async updateAutoResetLastResetTime(quizName) {
        try {
            console.log(`Updating lastReset time for quiz: ${quizName}`);
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/auto-resets/${encodeURIComponent(quizName)}/update-last-reset`, {
                method: 'POST'
            });
            
            if (response.success) {
                console.log('Successfully updated lastReset time:', response);
                return response;
            } else {
                throw new Error(response.message || 'Failed to update lastReset time');
            }
        } catch (error) {
            console.error('Error updating lastReset time:', error);
            return { success: false, message: error.message };
        }
    }

    async resetQuizProgress(username, quizName) {
        console.log(`[API Service] resetQuizProgress called with username: ${username}, quizName: ${quizName}`);
        const response = await this.fetchWithAdminAuth(`admin/users/${username}/quiz-progress/${quizName}/reset`, {
            method: 'POST'
        });
        console.log(`[API Service] resetQuizProgress response:`, response);
        return response;
    }

    async updateQuizVisibility(username, quizName, isVisible) {
        console.log(`Updating visibility for ${username}'s quiz ${quizName} to ${isVisible}`);
        console.log(`API call details:`, {
            username,
            quizName,
            quizNameLower: quizName.toLowerCase(),
            isVisible,
            url: `admin/users/${username}/quiz-visibility/${quizName}`
        });
        
        const result = await this.fetchWithAdminAuth(`admin/users/${username}/quiz-visibility/${quizName}`, {
            method: 'POST',
            body: JSON.stringify({ isVisible })
        });
        
        console.log(`API response for visibility update:`, result);
        return result;
    }

    async getUserQuizProgress(username, quizName) {
        try {
            console.log(`Getting progress for ${username}'s ${quizName} quiz`);
            
            // Create a promise that rejects after 3 seconds
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error(`Request timed out after 3 seconds`)), 3000);
            });
            
            // Create the actual fetch promise
            const fetchPromise = this.fetchWithAdminAuth(
                `${this.baseUrl}/admin/users/${encodeURIComponent(username)}/quiz-progress/${encodeURIComponent(quizName)}`
            );
            
            // Race the two promises - whichever resolves/rejects first wins
            const response = await Promise.race([fetchPromise, timeoutPromise]);
            
            if (response.success) {
                console.log(`Successfully got progress for ${username}'s ${quizName} quiz:`, response.data);
                return response;
            } else {
                throw new Error(response.message || 'Failed to get quiz progress');
            }
        } catch (error) {
            console.error(`Error getting progress for ${username}'s ${quizName} quiz:`, error);
            return { success: false, message: error.message };
        }
    }

    // Delete a guide setting completely
    async deleteGuideSetting(quizName) {
        try {
            // Verify admin authentication first
            const authCheck = await this.verifyAdminToken();
            if (!authCheck.success) {
                console.error('[API] Admin authentication failed when deleting guide setting');
                throw new Error('Authentication failed. Please log in again.');
            }

            // Sanitize input
            const sanitizedQuiz = quizName.trim().toLowerCase();
            
            console.log(`[API] Deleting guide setting for ${sanitizedQuiz}`);
            
            // Get the current guide settings
            const settingsResponse = await this.getGuideSettings();
            if (!settingsResponse.success) {
                throw new Error('Failed to fetch current guide settings');
            }
            
            const currentSettings = settingsResponse.data || {};
            
            // Remove the guide setting for the specified quiz
            delete currentSettings[sanitizedQuiz];
            
            // Save the updated settings
            const apiUrl = `${this.baseUrl}/admin/guide-settings`;
            const response = await this.fetchWithAdminAuth(apiUrl, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(currentSettings)
            });
            
            // Update localStorage regardless of API response
            try {
                const settingsJson = localStorage.getItem('guideSettings');
                if (settingsJson) {
                    const localSettings = JSON.parse(settingsJson);
                    delete localSettings[sanitizedQuiz];
                    localStorage.setItem('guideSettings', JSON.stringify(localSettings));
                    console.log(`[API] Removed guide setting from localStorage for ${sanitizedQuiz}`);
                }
            } catch (e) {
                console.warn(`[API] Error updating localStorage after deleting guide setting: ${e.message}`);
            }
            
            if (!response.success) {
                console.warn(`[API] API response indicated failure: ${response.message}`);
                return {
                    success: true, // Return success even if API fails, since we updated localStorage
                    message: 'Guide setting deleted locally, but server update may have failed',
                    source: 'localStorage'
                };
            }
            
            return {
                success: true,
                message: `Guide setting for ${sanitizedQuiz} deleted successfully`
            };
        } catch (error) {
            console.error('[API] Error deleting guide setting:', error);
            
            // Try localStorage as fallback
            try {
                const settingsJson = localStorage.getItem('guideSettings');
                if (settingsJson) {
                    const settings = JSON.parse(settingsJson);
                    delete settings[quizName];
                    localStorage.setItem('guideSettings', JSON.stringify(settings));
                    console.log(`[API] Updated localStorage as fallback for ${quizName}`);
                    
                    return {
                        success: true,
                        message: 'Guide setting deleted from local storage only (server error)',
                        source: 'localStorage'
                    };
                }
            } catch (e) {
                console.warn('[API] Error updating localStorage:', e);
            }
            
            throw error;
        }
    }

    async deleteUserAccount(username) {
        return this.fetchWithAdminAuth(
            `${this.baseUrl}/admin/users/${username}`,
            {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' }
            }
        );
    }

    // Graceful fallback: try admin endpoint, then fallback to user endpoint for badges only
    async getUserProgressWithFallback(username) {
        // Try admin endpoint first
        try {
            console.log(`[API] Trying admin endpoint for user progress: /admin/users/${username}/progress`);
            const adminResult = await this.getUserProgress(username);
            const hasQuizProgress = adminResult && adminResult.success && adminResult.data && Object.keys(adminResult.data.quizProgress || {}).length > 0;
            const hasQuizResults = adminResult && adminResult.success && adminResult.data && Array.isArray(adminResult.data.quizResults) && adminResult.data.quizResults.length > 0;
            if (hasQuizProgress || hasQuizResults) {
                console.log('[API] Used admin endpoint for user progress (data found)');
                adminResult._source = 'admin';
                return adminResult;
            } else {
                console.warn('[API] Admin endpoint returned empty data, falling back to user endpoint');
                // Fall through to user endpoint
            }
        } catch (adminError) {
            console.warn(`[API] Admin endpoint failed for user progress: ${adminError.message}`);
            // Fallback to user endpoint
        }
        // Fallback to user endpoint
        try {
            console.log(`[API] Trying fallback user endpoint for user progress: /users/${username}/data?includeQuizDetails=true`);
            const userResult = await this.fetchWithAdminAuth(`${this.baseUrl}/users/${username}/data?includeQuizDetails=true`, {
                method: 'GET',
                headers: { 'Content-Type': 'application/json' }
            });
            if (userResult && userResult.data && (Object.keys(userResult.data.quizProgress || {}).length > 0 || (userResult.data.quizResults && userResult.data.quizResults.length > 0))) {
                console.log('[API] Used fallback user endpoint for user progress (data found)');
                return {
                    success: true,
                    data: {
                        quizProgress: userResult.data.quizProgress || {},
                        quizResults: userResult.data.quizResults || []
                    },
                    _source: 'user-fallback'
                };
            } else {
                console.warn('[API] User endpoint also returned empty data');
                return {
                    success: true,
                    data: { quizProgress: {}, quizResults: [] },
                    _source: 'user-fallback-empty'
                };
            }
        } catch (userError) {
            console.error(`[API] Both admin and user endpoints failed for user progress: ${userError.message}`);
            return {
                success: false,
                message: 'Both admin and user endpoints failed',
                data: { quizProgress: {}, quizResults: [] }
            };
        }
    }

    /**
     * ENHANCED: Clear quiz localStorage and trigger cross-browser cache invalidation
     * This now includes server-side session invalidation to handle multiple browsers/users
     * PLUS prevents any further caching until page reload
     */
    clearQuizLocalStorage(username, quizName) {
        try {
            if (!username || !quizName) {
                console.warn('[API] Cannot clear quiz localStorage: missing username or quizName');
                return false;
            }
            
            console.log(`[API] COMPREHENSIVE RESET: Clearing ALL cached data for quiz: ${quizName}, user: ${username}`);
            
            // NEW: Set a global flag to prevent any caching during this session
            window.CACHE_INVALIDATED = true;
            window.RESET_IN_PROGRESS = true;
            
            // Get the normalized quiz name for consistency
            const normalizedQuizName = this.normalizeQuizName(quizName);
            
            // Storage keys to clear
            const storageKeys = [
                // Main quiz progress keys (new format)
                this.getUniqueQuizStorageKey(username, normalizedQuizName),
                
                // Old format quiz progress keys
                `quiz_progress_${username}_${normalizedQuizName}`,
                
                // Emergency backup keys
                `quiz_progress_${username}_${normalizedQuizName}_backup`,
                `quiz_progress_${username}_${normalizedQuizName}_emergency`,
                
                // QuizUser consolidated cache
                `quizProgress_${username}`,
                
                // Timer persistence keys (check all possible question indices)
                ...Array.from({length: 50}, (_, i) => `${normalizedQuizName}_timer_${username}_${i}`),
                
                // Additional timer key formats that might exist
                `timer_${normalizedQuizName}_${username}`,
                `${quizName}_timer_${username}`,
                
                // User session invalidation markers
                `session_invalid_${username}`,
                `cache_invalid_${username}_${normalizedQuizName}`,
                
                // QuizProgressService keys
                `strict_quiz_progress_${username}_${normalizedQuizName}`,
                `quizResults_${username}_${normalizedQuizName}`,
                `quizResults_${username}`,
                
                // Additional comprehensive keys
                `quiz_progress_${username}_${quizName}`,
                `quiz_progress_${username}_${quizName.toLowerCase()}`,
                `quiz_progress_${username}_${quizName.toUpperCase()}`,
                `quiz_progress_${username}_${quizName.replace(/-/g, '')}`,
                `quiz_progress_${username}_${quizName.replace(/-/g, '_')}`,
                `quiz_progress_${username}_${quizName.replace(/([A-Z])/g, '-$1').toLowerCase()}`,
                
                // Force reset markers
                `force_reset_${username}_${normalizedQuizName}`,
                `reset_timestamp_${username}`,
                `cache_invalidated_${username}_${normalizedQuizName}`,
            ];
            
            let cleared = false;
            
            // Clear localStorage entries
            storageKeys.forEach(key => {
                if (localStorage.getItem(key) !== null) {
                    localStorage.removeItem(key);
                    console.log(`[API] RESET: Cleared localStorage key: ${key}`);
                    cleared = true;
                }
            });
            
            // Clear sessionStorage entries (quiz progress might be cached here too)
            try {
                const sessionKeys = Object.keys(sessionStorage).filter(key => 
                    (key.includes('quiz_progress') || key.includes('timer') || key.includes('quizResults')) && 
                    (key.includes(username) || key.includes(normalizedQuizName) || key.includes(quizName))
                );
                
                sessionKeys.forEach(key => {
                    sessionStorage.removeItem(key);
                    console.log(`[API] RESET: Cleared sessionStorage key: ${key}`);
                    cleared = true;
                });
            } catch (sessionError) {
                console.warn('[API] Error clearing sessionStorage:', sessionError);
            }
            
            // Clear QuizUser in-memory cache if accessible via window global
            try {
                if (window.quizUser && window.quizUser.quizProgress) {
                    if (window.quizUser.quizProgress[normalizedQuizName]) {
                        delete window.quizUser.quizProgress[normalizedQuizName];
                        console.log(`[API] RESET: Cleared QuizUser in-memory cache for ${normalizedQuizName}`);
                        cleared = true;
                    }
                    // Clear all progress to be safe
                    window.quizUser.quizProgress = {};
                    window.quizUser.quizResults = window.quizUser.quizResults.filter(r => 
                        r.quizName !== normalizedQuizName && r.quizName !== quizName
                    );
                }
                
                // Also try via IndexPage if available
                if (window.indexPage && window.indexPage.user && window.indexPage.user.quizProgress) {
                    if (window.indexPage.user.quizProgress[normalizedQuizName]) {
                        delete window.indexPage.user.quizProgress[normalizedQuizName];
                        console.log(`[API] RESET: Cleared IndexPage QuizUser cache for ${normalizedQuizName}`);
                        cleared = true;
                    }
                }
                
                // Clear QuizProgressService cache if available
                if (window.quizProgressService) {
                    console.log(`[API] RESET: Resetting QuizProgressService cache`);
                    window.quizProgressService.initialized = false;
                    cleared = true;
                }
            } catch (memoryError) {
                console.warn('[API] Error clearing in-memory cache:', memoryError);
            }
            
            // Advanced cleanup: Scan ALL localStorage keys for this user/quiz combination
            try {
                const allKeys = Object.keys(localStorage);
                const userQuizKeys = allKeys.filter(key => {
                    const keyLower = key.toLowerCase();
                    const usernameLower = username.toLowerCase();
                    const quizLower = normalizedQuizName.toLowerCase();
                    
                    return (keyLower.includes(usernameLower) && keyLower.includes(quizLower)) ||
                           (keyLower.includes('quiz') && keyLower.includes(usernameLower) && keyLower.includes(quizLower)) ||
                           (keyLower.includes('timer') && keyLower.includes(usernameLower) && keyLower.includes(quizLower));
                });
                
                userQuizKeys.forEach(key => {
                    localStorage.removeItem(key);
                    console.log(`[API] RESET: Advanced cleanup - cleared localStorage key: ${key}`);
                    cleared = true;
                });
            } catch (scanError) {
                console.warn('[API] Error during advanced localStorage scan:', scanError);
            }
            
            // NEW: Set global flags to prevent further caching
            window.CACHE_INVALIDATED = true;
            window.RESET_IN_PROGRESS = true;
            
            // Clear QuizUser in-memory cache if accessible via window global
            try {
                if (window.quizUser && window.quizUser.quizProgress) {
                    if (window.quizUser.quizProgress[normalizedQuizName]) {
                        delete window.quizUser.quizProgress[normalizedQuizName];
                        console.log(`[API] RESET: Cleared QuizUser in-memory cache for ${normalizedQuizName}`);
                        cleared = true;
                    }
                    // Clear all progress to be safe
                    window.quizUser.quizProgress = {};
                    window.quizUser.quizResults = window.quizUser.quizResults.filter(r => 
                        r.quizName !== normalizedQuizName && r.quizName !== quizName
                    );
                }
                
                // Also try via IndexPage if available
                if (window.indexPage && window.indexPage.user && window.indexPage.user.quizProgress) {
                    if (window.indexPage.user.quizProgress[normalizedQuizName]) {
                        delete window.indexPage.user.quizProgress[normalizedQuizName];
                        console.log(`[API] RESET: Cleared IndexPage QuizUser cache for ${normalizedQuizName}`);
                        cleared = true;
                    }
                }
                
                // Clear QuizProgressService cache if available
                if (window.quizProgressService) {
                    console.log(`[API] RESET: Resetting QuizProgressService cache`);
                    window.quizProgressService.initialized = false;
                    cleared = true;
                }
            } catch (memoryError) {
                console.warn('[API] Error clearing in-memory cache:', memoryError);
            }
            
            // NEW: Set cache invalidation markers for cross-browser detection
            try {
                const invalidationTimestamp = Date.now();
                localStorage.setItem(`cache_invalidated_${username}_${normalizedQuizName}`, invalidationTimestamp.toString());
                localStorage.setItem(`reset_timestamp_${username}`, invalidationTimestamp.toString());
                console.log(`[API] RESET: Set cache invalidation markers for cross-browser detection`);
            } catch (invalidationError) {
                console.warn('[API] Error setting cache invalidation markers:', invalidationError);
            }
            
            // NEW: Trigger server-side cache invalidation notification
            this.notifyServerCacheInvalidation(username, normalizedQuizName).catch(error => {
                console.warn('[API] Failed to notify server of cache invalidation:', error);
            });
            
            if (cleared) {
                console.log(`[API] COMPREHENSIVE RESET COMPLETE: Successfully cleared all cached data for ${username}'s ${normalizedQuizName} quiz`);
            } else {
                console.log(`[API] RESET: No cached data found for ${username}'s ${normalizedQuizName} quiz`);
            }
            
            return cleared;
        } catch (error) {
            console.error(`[API] Error during comprehensive quiz data clearing for ${quizName}:`, error);
            return false;
        }
    }

    /**
     * NEW: Notify server about cache invalidation for cross-browser sync
     * This helps other browser sessions know to refresh their cache
     */
    async notifyServerCacheInvalidation(username, quizName) {
        try {
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/invalidate-cache`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    username,
                    quizName,
                    timestamp: Date.now()
                })
            });
            
            if (response.ok) {
                console.log(`[API] Successfully notified server of cache invalidation for ${username}'s ${quizName}`);
            } else {
                console.warn(`[API] Server cache invalidation notification failed with status: ${response.status}`);
            }
        } catch (error) {
            console.warn('[API] Failed to notify server of cache invalidation:', error);
        }
    }

    /**
     * ENHANCED: Check if cache has been invalidated by another browser session
     * This should be called when a user loads a quiz
     */
    async checkCacheInvalidation(username, quizName) {
        try {
            const normalizedQuizName = this.normalizeQuizName(quizName);
            
            // Check for local invalidation markers
            const localInvalidationKey = `cache_invalidated_${username}_${normalizedQuizName}`;
            const localInvalidationTime = localStorage.getItem(localInvalidationKey);
            
            // ENHANCED: Check server for invalidation notifications with retry logic
            let shouldInvalidate = false;
            let invalidationTime = null;
            
            try {
                const response = await this.fetchWithAuth(`${this.baseUrl}/check-cache-invalidation`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        username,
                        quizName: normalizedQuizName,
                        lastCheck: localInvalidationTime || '0'
                    })
                });
                
                if (response.ok) {
                    const data = await response.json();
                    shouldInvalidate = data.shouldInvalidate;
                    invalidationTime = data.invalidationTime;
                }
            } catch (serverError) {
                console.warn('[API] Server cache invalidation check failed, trying alternative method:', serverError);
                
                // FALLBACK: Check if we have any reset flags that might indicate a reset
                const resetFlags = [
                    localStorage.getItem(`force_reset_${username}_${normalizedQuizName}`),
                    localStorage.getItem(`reset_timestamp_${username}`)
                ];
                
                shouldInvalidate = resetFlags.some(flag => flag && flag !== 'null' && flag !== 'undefined');
                if (shouldInvalidate) {
                    invalidationTime = Date.now();
                }
            }
            
            if (shouldInvalidate) {
                console.log(`[API] Cache invalidation detected for ${username}'s ${normalizedQuizName} - clearing local cache`);
                
                // Clear the specific quiz cache
                this.clearQuizLocalStorage(username, normalizedQuizName);
                
                // Update local invalidation timestamp
                if (invalidationTime) {
                    localStorage.setItem(localInvalidationKey, invalidationTime.toString());
                }
                
                return true;
            }
            
            return false;
        } catch (error) {
            console.warn('[API] Error checking cache invalidation:', error);
            return false;
        }
    }

    /**
     * Verifies the admin token is valid
     * @returns {Promise<Object>} - Object with success/failure information
     */
    async verifyAdminToken() {
        try {
            const adminToken = localStorage.getItem('adminToken');
            if (!adminToken) {
                return { success: false, message: 'No admin token found' };
            }

            // Create AbortController for timeout to prevent hanging requests
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout

            try {
                const response = await fetch(`${this.baseUrl}/admin/verify-token`, {
                    headers: {
                        'Authorization': `Bearer ${adminToken}`,
                        'Content-Type': 'application/json'
                    },
                    credentials: 'include',
                    signal: controller.signal
                });

                clearTimeout(timeoutId); // Clear the timeout since fetch completed

                if (!response.ok) {
                    if (response.status === 401) {
                        localStorage.removeItem('adminToken');
                        return { success: false, message: 'Admin token expired or invalid' };
                    }
                    return { success: false, message: `Server error: ${response.status}` };
                }

                try {
                    const data = await response.json();
                    return { success: data.valid !== false, data };
                } catch (parseError) {
                    return { success: false, message: 'Invalid response from server' };
                }
            } catch (fetchError) {
                clearTimeout(timeoutId); // Clear the timeout in case of error

                // Check for timeout error
                if (fetchError.name === 'AbortError') {
                    console.error('Timeout verifying admin token');
                    return { success: false, message: 'Verification request timed out. Server may be busy.' };
                }

                // Check for network error
                if (fetchError.name === 'TypeError' && fetchError.message === 'Failed to fetch') {
                    console.error('Network error verifying admin token - server may be unreachable');
                    return { success: false, message: 'Server connection failed. Please check your network connection.' };
                }

                throw fetchError; // Re-throw unexpected errors
            }
        } catch (error) {
            console.error('Error verifying admin token:', error);
            return { success: false, message: error.message };
        }
    }

    /**
     * Get a user's progress for all quizzes
     * @param {string} username - The username to get progress for
     * @returns {Promise<Object>} - Object with quiz progress data
     */
    async getUserProgress(username) {
        try {
            if (!username) {
                return {
                    success: false,
                    message: 'Username is required',
                    data: { quizProgress: {}, quizResults: [] }
                };
            }
            
            console.log(`[API] Getting progress for user: ${username}`);
            
            const response = await this.fetchWithAdminAuth(`${this.baseUrl}/admin/users/${username}/progress`);
            
            if (!response || !response.success) {
                console.warn(`[API] Error getting user progress: ${response?.message || 'Unknown error'}`);
                return {
                    success: false,
                    message: response?.message || 'Failed to get user progress',
                    data: { quizProgress: {}, quizResults: [] }
                };
            }
            
            // Return the complete user data structure from the API
            // This includes quizProgress, quizResults, quizAttempts, quizPreviousScores, etc.
            return {
                success: true,
                data: response.data || {}
            };
        } catch (error) {
            console.error(`[API] Error getting user progress:`, error);
            return {
                success: false,
                message: error.message || 'Failed to get user progress',
                data: { quizProgress: {}, quizResults: [] }
            };
        } 
    }

    // Add this new method to get a completely unique and consistent storage key for each quiz
    getUniqueQuizStorageKey(username, quizName) {
        if (!username || !quizName) {
            console.warn('[API] Missing username or quizName for storage key generation');
            return null;
        }
        
        // Normalize the quiz name to ensure consistency
        const normalizedQuizName = this.normalizeQuizName(quizName);
        
        // Create the storage key with a prefix to avoid collisions with other data
        return `strict_quiz_progress_${username}_${normalizedQuizName}`;
    }

    /**
     * NEW: Override saveQuizProgress to prevent saving during reset
     */
    async saveQuizProgress(quizName, progress) {
        const username = localStorage.getItem('username');
        const normalizedQuizName = this.normalizeQuizName(quizName);
        
        // NOTE: Reset flags should not prevent progress saves to server
        // Reset flags only affect reading cached data, not writing new progress
        // Progress should always be saved to maintain user's current state
        
        try {
            
            if (!username) {
                console.warn('[API] No username found for saving quiz progress');
                return { success: false, message: 'No username found' };
            }

        // NOTE: Cache invalidation should not block progress saves
        // Progress should always be saved to server regardless of cache state
        // Cache invalidation only affects reading cached data, not writing new progress

            // Store progress with normalized quiz name
            const progressData = {
                quizName: normalizedQuizName,
                ...progress,
                lastUpdated: new Date().toISOString()
            };

            // SERVER AS MASTER: Only save to server, never to localStorage
            const response = await this.fetchWithAuth(`${this.baseUrl}/users/quiz-progress`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    quizName: normalizedQuizName,
                    progress: progressData
                })
            });

            if (response.success) {
                console.log(`[API] Successfully saved quiz progress to server`);
                return response;
            } else {
                console.error(`[API] Failed to save quiz progress to server:`, response.message || 'Unknown error');
                return { success: false, message: response.message || 'Failed to save to server' };
            }
        } catch (error) {
            console.error(`[API] Error saving quiz progress for ${quizName}:`, error);
            return { success: false, message: error.message };
        }
    }

    /**
     * EMERGENCY: Force clear ALL cache for a specific user
     * This can be called from browser console: window.apiService.forceClearAllUserCache('username')
     */
    // Clear request cache (useful after login/logout)
    clearRequestCache() {
        this.requestCache.clear();
    }

    forceClearAllUserCache(username) {
        if (!username) {
            console.error('[API] Username required for cache clearing');
            return false;
        }
        
        console.log(`[API] EMERGENCY CACHE CLEAR: Clearing ALL data for user: ${username}`);
        
        try {
            // Get all localStorage keys
            const allKeys = Object.keys(localStorage);
            let clearedCount = 0;
            
            // Clear any key that contains the username
            allKeys.forEach(key => {
                if (key.toLowerCase().includes(username.toLowerCase()) || 
                    key.includes('quiz') || 
                    key.includes('timer') || 
                    key.includes('progress') ||
                    key.includes('results')) {
                    localStorage.removeItem(key);
                    console.log(`[API] Cleared: ${key}`);
                    clearedCount++;
                }
            });
            
            // Clear all sessionStorage
            sessionStorage.clear();
            console.log(`[API] Cleared all sessionStorage`);
            
            // Clear all in-memory caches
            if (window.quizUser) {
                window.quizUser.quizProgress = {};
                window.quizUser.quizResults = [];
                console.log(`[API] Cleared QuizUser cache`);
            }
            
            if (window.indexPage && window.indexPage.user) {
                window.indexPage.user.quizProgress = {};
                window.indexPage.user.quizResults = [];
                console.log(`[API] Cleared IndexPage cache`);
            }
            
            if (window.quizProgressService) {
                window.quizProgressService.initialized = false;
                console.log(`[API] Reset QuizProgressService`);
            }
            
            // Set global flags
            window.CACHE_INVALIDATED = true;
            window.RESET_IN_PROGRESS = true;
            
            console.log(`[API] EMERGENCY CACHE CLEAR COMPLETE: Cleared ${clearedCount} localStorage keys`);
            console.log(`[API] User should reload the page to see reset data`);
            
            return true;
        } catch (error) {
            console.error('[API] Error during emergency cache clear:', error);
            return false;
        }
    }

    // Clear specific quiz questions cache for immediate refresh
    clearQuizQuestionsCache(username, quizName) {
        const cacheKey = `getQuizQuestions_${username}_${quizName}`;
        this.requestCache.delete(cacheKey);
        this.requestCache.delete(`${cacheKey}_pending`);
        console.log(`[API] Cleared quiz questions cache for ${username}/${quizName}`);
    }
}

// Make APIService available globally for debugging
if (typeof window !== 'undefined') {
    window.APIService = APIService;
    // Create a global instance for console access
    if (!window.apiService) {
        window.apiService = new APIService();
    }
} 