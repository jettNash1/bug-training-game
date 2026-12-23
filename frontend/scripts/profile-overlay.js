const PROFILE_OVERLAY_SELECTOR = '.profile-overlay';
const PROFILE_TOAST_SELECTOR = '.profile-toast';
const TOAST_VISIBLE_MS = 5000;
let toastHideTimer = null;

async function getApiService() {
    const { APIService } = await import('../api-service.js');
    return new APIService();
}

function clearProfileToast() {
    if (toastHideTimer) {
        clearTimeout(toastHideTimer);
        toastHideTimer = null;
    }

    document.querySelector(PROFILE_TOAST_SELECTOR)?.remove();
}

function closeProfileOverlay(overlay, handleEscape) {
    overlay.remove();
    document.removeEventListener('keydown', handleEscape);
    clearProfileToast();
}

function showProfileToast(message, type) {
    clearProfileToast();

    const profileContent = document.querySelector('.profile-content');
    if (!profileContent) {
        return;
    }

    const toast = document.createElement('div');
    toast.className = `profile-toast ${type}`;
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = message;
    profileContent.insertBefore(toast, profileContent.firstChild);
    profileContent.scrollTop = 0;

    toastHideTimer = setTimeout(() => {
        clearProfileToast();
    }, TOAST_VISIBLE_MS);
}

async function handlePasswordChange() {
    const currentPassword = document.getElementById('current-password')?.value || '';
    const newPassword = document.getElementById('new-password')?.value || '';
    const confirmPassword = document.getElementById('confirm-new-password')?.value || '';

    if (!currentPassword || !newPassword || !confirmPassword) {
        showProfileToast('Please fill in all fields.', 'error');
        return;
    }

    if (newPassword.length < 6) {
        showProfileToast('New password must be at least 6 characters long.', 'error');
        return;
    }

    if (newPassword !== confirmPassword) {
        showProfileToast('New passwords do not match.', 'error');
        return;
    }

    try {
        const apiService = await getApiService();
        const response = await apiService.changeUserPassword(currentPassword, newPassword);

        if (!response.success) {
            throw new Error(response.message || 'Failed to change password');
        }

        showProfileToast('Password changed successfully!', 'success');
        document.getElementById('current-password').value = '';
        document.getElementById('new-password').value = '';
        document.getElementById('confirm-new-password').value = '';
    } catch (error) {
        console.error('Failed to change password:', error);
        showProfileToast(error.message || 'Failed to change password. Please check your current password.', 'error');
    }
}

export function showProfileOverlay() {
    const username = localStorage.getItem('username');
    if (!username) {
        alert('Unable to load profile. Please log in again.');
        return;
    }

    const existingOverlay = document.querySelector(PROFILE_OVERLAY_SELECTOR);
    if (existingOverlay) {
        existingOverlay.remove();
    }

    const overlay = document.createElement('div');
    overlay.className = 'profile-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'profile-title');

    const content = document.createElement('div');
    content.className = 'profile-content';

    const header = document.createElement('div');
    header.className = 'profile-header';
    header.innerHTML = `
        <h2 id="profile-title">My Profile</h2>
        <button type="button" class="profile-close-btn" aria-label="Close profile">&times;</button>
    `;

    const profileSection = document.createElement('div');
    profileSection.className = 'profile-section';
    profileSection.innerHTML = `
        <h3>User Information</h3>
        <div class="profile-info">
            <div class="profile-info-item">
                <span class="profile-info-label">Username:</span>
                <span class="profile-info-value" id="profile-username"></span>
            </div>
            <div class="profile-info-item">
                <span class="profile-info-label">Role:</span>
                <span class="profile-info-value">Learner</span>
            </div>
        </div>
    `;
    profileSection.querySelector('#profile-username').textContent = username;

    const passwordSection = document.createElement('div');
    passwordSection.className = 'profile-section';
    passwordSection.innerHTML = `
        <h3>Change Password</h3>
        <form class="password-change-form" id="password-change-form">
            <div class="form-group">
                <label for="current-password">Current Password:</label>
                <input type="password" id="current-password" class="form-control" required minlength="6" aria-label="Current password">
            </div>
            <div class="form-group">
                <label for="new-password">New Password:</label>
                <input type="password" id="new-password" class="form-control" required minlength="6" aria-label="New password">
            </div>
            <div class="form-group">
                <label for="confirm-new-password">Confirm New Password:</label>
                <input type="password" id="confirm-new-password" class="form-control" required minlength="6" aria-label="Confirm new password">
            </div>
            <button type="submit" class="profile-btn profile-btn-primary" aria-label="Change password">
                <i class="fa-solid fa-key"></i>
                Change Password
            </button>
        </form>
    `;

    const sections = document.createElement('div');
    sections.className = 'profile-sections';
    sections.appendChild(profileSection);
    sections.appendChild(passwordSection);

    content.appendChild(header);
    content.appendChild(sections);
    overlay.appendChild(content);
    document.body.appendChild(overlay);

    const handleEscape = (event) => {
        if (event.key === 'Escape') {
            closeProfileOverlay(overlay, handleEscape);
        }
    };

    overlay.querySelector('.profile-close-btn').addEventListener('click', () => {
        closeProfileOverlay(overlay, handleEscape);
    });

    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) {
            closeProfileOverlay(overlay, handleEscape);
        }
    });

    document.addEventListener('keydown', handleEscape);

    overlay.querySelector('#password-change-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        await handlePasswordChange();
    });

    overlay.querySelector('.profile-close-btn').focus();
}

export function bindProfileButtons() {
    document.querySelectorAll('.profile-button').forEach((profileButton) => {
        if (profileButton.dataset.profileBound === 'true') {
            return;
        }

        profileButton.dataset.profileBound = 'true';
        profileButton.addEventListener('click', (event) => {
            event.preventDefault();
            showProfileOverlay();
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindProfileButtons);
} else {
    bindProfileButtons();
}
