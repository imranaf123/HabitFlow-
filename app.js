// ============================================
// HABITFLOW PWA - COMPLETE APPLICATION LOGIC
// All functionality in one file for easy mobile editing
// Built by Imran Afzal
// ============================================

'use strict';

// ============================================
// 1. DATABASE (IndexedDB wrapper)
// ============================================

const DB = {
    name: 'HabitFlowDB',
    version: 1,
    db: null,

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.name, this.version);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Habits store
                if (!db.objectStoreNames.contains('habits')) {
                    const habitStore = db.createObjectStore('habits', { keyPath: 'id', autoIncrement: true });
                    habitStore.createIndex('createdAt', 'createdAt', { unique: false });
                }

                // Completions store
                if (!db.objectStoreNames.contains('completions')) {
                    const completionStore = db.createObjectStore('completions', { keyPath: 'id', autoIncrement: true });
                    completionStore.createIndex('habitId', 'habitId', { unique: false });
                    completionStore.createIndex('date', 'date', { unique: false });
                }

                // Settings store
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }

                // Achievements store
                if (!db.objectStoreNames.contains('achievements')) {
                    const achievementStore = db.createObjectStore('achievements', { keyPath: 'id' });
                    achievementStore.createIndex('unlockedAt', 'unlockedAt', { unique: false });
                }
            };
        });
    },

    async add(storeName, data) {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.add(data);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async get(storeName, key) {
        const tx = this.db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async getAll(storeName) {
        const tx = this.db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async update(storeName, data) {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.put(data);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async delete(storeName, key) {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.delete(key);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    },

    async clear(storeName) {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        return new Promise((resolve, reject) => {
            const request = store.clear();
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }
};

// ============================================
// 2. CORE APP LOGIC (habits CRUD)
// ============================================

const HabitManager = {
    habits: [],
    completions: [],
    currentEditId: null,

    async loadHabits() {
        this.habits = await DB.getAll('habits');
        this.completions = await DB.getAll('completions');
        return this.habits;
    },

    async createHabit(habitData) {
        const habit = {
            name: habitData.name,
            category: habitData.category,
            icon: habitData.icon,
            color: habitData.color,
            difficulty: habitData.difficulty,
            reminderTime: habitData.reminderTime,
            createdAt: new Date().toISOString(),
            archived: false
        };

        const id = await DB.add('habits', habit);
        habit.id = id;
        this.habits.push(habit);

        // Schedule notification
        if (await NotificationManager.hasPermission()) {
            NotificationManager.scheduleHabitReminder(habit);
        }

        // Check achievements
        await Gamification.checkAchievements();

        return habit;
    },

    async updateHabit(id, habitData) {
        const habit = this.habits.find(h => h.id === id);
        if (!habit) return;

        Object.assign(habit, habitData);
        await DB.update('habits', habit);

        // Reschedule notification
        if (await NotificationManager.hasPermission()) {
            NotificationManager.scheduleHabitReminder(habit);
        }

        return habit;
    },

    async deleteHabit(id) {
        const index = this.habits.findIndex(h => h.id === id);
        if (index === -1) return;

        this.habits.splice(index, 1);
        await DB.delete('habits', id);

        // Delete all completions for this habit
        const completionsToDelete = this.completions.filter(c => c.habitId === id);
        for (const completion of completionsToDelete) {
            await DB.delete('completions', completion.id);
        }
        this.completions = this.completions.filter(c => c.habitId !== id);
    },

    async toggleCompletion(habitId, date = new Date().toISOString().split('T')[0]) {
        const existing = this.completions.find(c => c.habitId === habitId && c.date === date);

        if (existing) {
            // Remove completion
            await DB.delete('completions', existing.id);
            this.completions = this.completions.filter(c => c.id !== existing.id);
            return false;
        } else {
            // Add completion
            const completion = {
                habitId,
                date,
                createdAt: new Date().toISOString(),
                note: ''
            };
            const id = await DB.add('completions', completion);
            completion.id = id;
            this.completions.push(completion);

            // Check for achievements
            await Gamification.checkAchievements();

            // Show celebration for milestones
            const streak = this.getStreak(habitId);
            if ([3, 7, 30, 100, 365].includes(streak)) {
                UI.showConfetti();
                UI.showToast(`🎉 ${streak}-day streak! Amazing!`, 'success');
            }

            return true;
        }
    },

    isCompletedToday(habitId) {
        const today = new Date().toISOString().split('T')[0];
        return this.completions.some(c => c.habitId === habitId && c.date === today);
    },

    getStreak(habitId) {
        const completionDates = this.completions
            .filter(c => c.habitId === habitId)
            .map(c => c.date)
            .sort()
            .reverse();

        if (completionDates.length === 0) return 0;

        let streak = 0;
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        for (let i = 0; i < completionDates.length; i++) {
            const checkDate = new Date(today);
            checkDate.setDate(checkDate.getDate() - i);
            const checkDateStr = checkDate.toISOString().split('T')[0];

            if (completionDates.includes(checkDateStr)) {
                streak++;
            } else {
                break;
            }
        }

        return streak;
    },

    getLongestStreak(habitId) {
        const completionDates = this.completions
            .filter(c => c.habitId === habitId)
            .map(c => c.date)
            .sort();

        if (completionDates.length === 0) return 0;

        let maxStreak = 1;
        let currentStreak = 1;

        for (let i = 1; i < completionDates.length; i++) {
            const prevDate = new Date(completionDates[i - 1]);
            const currDate = new Date(completionDates[i]);
            const diffDays = Math.floor((currDate - prevDate) / (1000 * 60 * 60 * 24));

            if (diffDays === 1) {
                currentStreak++;
                maxStreak = Math.max(maxStreak, currentStreak);
            } else {
                currentStreak = 1;
            }
        }

        return maxStreak;
    },

    getCompletionRate() {
        if (this.habits.length === 0) return 0;
        const today = new Date().toISOString().split('T')[0];
        const completedToday = this.completions.filter(c => c.date === today).length;
        return Math.round((completedToday / this.habits.length) * 100);
    },

    getTotalPoints() {
        let points = 0;
        for (const completion of this.completions) {
            const habit = this.habits.find(h => h.id === completion.habitId);
            if (!habit) continue;

            const basePoints = {
                easy: 10,
                medium: 20,
                hard: 30
            }[habit.difficulty] || 10;

            // Bonus for early completion
            const completionTime = new Date(completion.createdAt).getHours();
            const bonus = completionTime < 8 ? 5 : 0;

            points += basePoints + bonus;
        }
        return points;
    }
};

// ============================================
// 3. UI CONTROLLER (render functions)
// ============================================

const UI = {
    currentScreen: 'home',

    init() {
        this.updateDate();
        this.setupEventListeners();
        this.applyTheme();
        this.render();
    },

    setupEventListeners() {
        // Navigation
        document.querySelectorAll('.nav-item').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const screen = e.currentTarget.dataset.screen;
                this.navigateTo(screen);
            });
        });

        // Add habit button
        document.getElementById('add-habit-btn').addEventListener('click', () => {
            this.openHabitModal();
        });

        // Modal close buttons
        document.querySelectorAll('.modal-close').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.target.closest('.modal').classList.add('hidden');
            });
        });

        // Modal overlay close
        document.querySelectorAll('.modal-overlay').forEach(overlay => {
            overlay.addEventListener('click', (e) => {
                e.target.closest('.modal').classList.add('hidden');
            });
        });

        // Save habit
        document.getElementById('save-habit-btn').addEventListener('click', () => {
            this.saveHabit();
        });

        // Icon picker
        document.querySelectorAll('.icon-option').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('.icon-option').forEach(b => b.classList.remove('active'));
                e.currentTarget.classList.add('active');
            });
        });

        // Color picker
        document.querySelectorAll('.color-option').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('.color-option').forEach(b => b.classList.remove('active'));
                e.currentTarget.classList.add('active');
            });
        });

        // Theme selector
        document.querySelectorAll('.theme-swatch').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const theme = e.currentTarget.dataset.theme;
                this.setTheme(theme);
            });
        });

        // Theme toggle button
        document.getElementById('theme-btn').addEventListener('click', () => {
            this.navigateTo('settings');
        });

        // Notifications toggle
        document.getElementById('notifications-toggle').addEventListener('change', async (e) => {
            if (e.target.checked) {
                await NotificationManager.requestPermission();
            }
            await Settings.set('notificationsEnabled', e.target.checked);
        });

        // Quiet hours toggle
        document.getElementById('quiet-hours-toggle').addEventListener('change', async (e) => {
            await Settings.set('quietHours', e.target.checked);
        });

        // Export buttons
        document.getElementById('export-json-btn').addEventListener('click', () => {
            this.exportJSON();
        });

        document.getElementById('export-csv-btn').addEventListener('click', () => {
            this.exportCSV();
        });

        document.getElementById('export-btn').addEventListener('click', () => {
            this.exportJSON();
        });

        // Import button
        document.getElementById('import-btn').addEventListener('click', () => {
            document.getElementById('import-file-input').click();
        });

        document.getElementById('import-file-input').addEventListener('change', (e) => {
            this.importData(e.target.files[0]);
        });

        // Clear data
        document.getElementById('clear-data-btn').addEventListener('click', () => {
            if (confirm('Are you sure? This will delete ALL your data permanently!')) {
                this.clearAllData();
            }
        });

        // About button
        document.getElementById('about-btn').addEventListener('click', () => {
            this.openAboutModal();
        });

        // Share app button
        document.getElementById('share-app-btn').addEventListener('click', () => {
            this.shareApp();
        });

        // Developer name easter egg
        let tapCount = 0;
        document.getElementById('developer-name').addEventListener('click', () => {
            tapCount++;
            if (tapCount === 7) {
                this.setTheme('cyber');
                this.showToast('🎮 Secret Cyber theme unlocked!', 'success');
                tapCount = 0;
            }
        });

        // Chart tabs
        document.querySelectorAll('.tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                const tabName = e.currentTarget.dataset.tab;
                document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                e.currentTarget.classList.add('active');
                document.querySelector(`[data-content="${tabName}"]`).classList.add('active');

                // Render chart if needed
                if (tabName === 'trends') Analytics.renderTrendsChart();
                if (tabName === 'weekday') Analytics.renderWeekdayChart();
                if (tabName === 'insights') Analytics.renderInsights();
            });
        });
    },

    updateDate() {
        const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        const dateStr = new Date().toLocaleDateString('en-US', options);
        const dateEl = document.getElementById('current-date');
        if (dateEl) dateEl.textContent = dateStr;
    },

    navigateTo(screen) {
        this.currentScreen = screen;

        // Update screens
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById(`${screen}-screen`).classList.add('active');

        // Update nav
        document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
        document.querySelector(`[data-screen="${screen}"]`).classList.add('active');

        // Render screen content
        if (screen === 'home') this.renderHome();
        if (screen === 'stats') this.renderStats();
        if (screen === 'rewards') this.renderRewards();
        if (screen === 'settings') this.renderSettings();

        // Haptic feedback
        this.vibrate(10);
    },

    async render() {
        await HabitManager.loadHabits();
        this.renderHome();
        this.updateStats();
    },

    renderHome() {
        const container = document.getElementById('habits-list');
        const emptyState = document.getElementById('empty-state');

        if (HabitManager.habits.length === 0) {
            container.innerHTML = '';
            emptyState.classList.remove('hidden');
            return;
        }

        emptyState.classList.add('hidden');

        const html = HabitManager.habits.map(habit => {
            const completed = HabitManager.isCompletedToday(habit.id);
            const streak = HabitManager.getStreak(habit.id);

            return `
                <div class="habit-card ${completed ? 'completed' : ''}" data-id="${habit.id}">
                    <div class="habit-checkbox" onclick="UI.toggleHabit(${habit.id})">
                        <span class="habit-checkbox-icon">✓</span>
                    </div>
                    <div class="habit-icon" style="background: ${habit.color}20; color: ${habit.color}">
                        ${habit.icon}
                    </div>
                    <div class="habit-info">
                        <div class="habit-name">${habit.name}</div>
                        <div class="habit-meta">
                            <span class="habit-streak">🔥 ${streak}</span>
                            <span class="habit-category">${habit.category}</span>
                        </div>
                    </div>
                    <div class="habit-actions">
                        <button class="habit-action-btn" onclick="UI.editHabit(${habit.id})" title="Edit">
                            ✏️
                        </button>
                        <button class="habit-action-btn" onclick="UI.deleteHabit(${habit.id})" title="Delete">
                            🗑️
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        container.innerHTML = html;
        this.updateStats();
    },

    updateStats() {
        const totalHabits = HabitManager.habits.length;
        const completionRate = HabitManager.getCompletionRate();
        const maxStreak = Math.max(...HabitManager.habits.map(h => HabitManager.getStreak(h.id)), 0);

        document.getElementById('total-habits').textContent = totalHabits;
        document.getElementById('completion-rate').textContent = `${completionRate}%`;
        document.getElementById('current-streak').textContent = `🔥${maxStreak}`;

        // Update motivation
        const motivations = [
            'Rise and grind! 💪',
            'You\'ve got this! 🚀',
            'Make today count! ⭐',
            'One step at a time! 🎯',
            'Progress over perfection! 🌟',
            'Keep pushing forward! 💫',
            'Believe in yourself! ✨',
            'Stay consistent! 🔥'
        ];
        const motivation = motivations[Math.floor(Math.random() * motivations.length)];
        const motivationEl = document.getElementById('motivation');
        if (motivationEl) {
            motivationEl.querySelector('.motivation-text').textContent = motivation;
        }
    },

    async toggleHabit(habitId) {
        const completed = await HabitManager.toggleCompletion(habitId);
        this.renderHome();
        this.vibrate(20);

        if (completed) {
            this.showToast('✅ Habit completed!', 'success');
        }
    },

    openHabitModal(habitId = null) {
        const modal = document.getElementById('habit-modal');
        const title = document.getElementById('modal-title');

        HabitManager.currentEditId = habitId;

        if (habitId) {
            // Edit mode
            const habit = HabitManager.habits.find(h => h.id === habitId);
            if (!habit) return;

            title.textContent = 'Edit Habit';
            document.getElementById('habit-name').value = habit.name;
            document.getElementById('habit-category').value = habit.category;
            document.getElementById('habit-difficulty').value = habit.difficulty;
            document.getElementById('habit-reminder').value = habit.reminderTime;

            // Set icon
            document.querySelectorAll('.icon-option').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.icon === habit.icon);
            });

            // Set color
            document.querySelectorAll('.color-option').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.color === habit.color);
            });
        } else {
            // Create mode
            title.textContent = 'Add Habit';
            document.getElementById('habit-name').value = '';
            document.getElementById('habit-category').value = 'exercise';
            document.getElementById('habit-difficulty').value = 'medium';
            document.getElementById('habit-reminder').value = '09:00';

            // Reset selections
            document.querySelectorAll('.icon-option').forEach((btn, i) => {
                btn.classList.toggle('active', i === 0);
            });
            document.querySelectorAll('.color-option').forEach((btn, i) => {
                btn.classList.toggle('active', i === 0);
            });
        }

        modal.classList.remove('hidden');
    },

    async saveHabit() {
        const name = document.getElementById('habit-name').value.trim();
        if (!name) {
            this.showToast('Please enter a habit name', 'error');
            return;
        }

        const habitData = {
            name,
            category: document.getElementById('habit-category').value,
            icon: document.querySelector('.icon-option.active').dataset.icon,
            color: document.querySelector('.color-option.active').dataset.color,
            difficulty: document.getElementById('habit-difficulty').value,
            reminderTime: document.getElementById('habit-reminder').value
        };

        if (HabitManager.currentEditId) {
            await HabitManager.updateHabit(HabitManager.currentEditId, habitData);
            this.showToast('✅ Habit updated!', 'success');
        } else {
            await HabitManager.createHabit(habitData);
            this.showToast('✅ Habit created!', 'success');
        }

        document.getElementById('habit-modal').classList.add('hidden');
        this.renderHome();
        this.vibrate(30);
    },

    editHabit(habitId) {
        this.openHabitModal(habitId);
    },

    async deleteHabit(habitId) {
        if (!confirm('Delete this habit? All progress will be lost.')) return;

        await HabitManager.deleteHabit(habitId);
        this.showToast('🗑️ Habit deleted', 'info');
        this.renderHome();
        this.vibrate(20);
    },

    renderStats() {
        Analytics.renderHeatmap();
        Analytics.renderTrendsChart();
        Analytics.renderTopHabits();
    },

    renderRewards() {
        Gamification.renderLevel();
        Gamification.renderAchievements();
        Gamification.renderDailyChallenge();
    },

    renderSettings() {
        // Update toggles
        Settings.get('notificationsEnabled').then(enabled => {
            document.getElementById('notifications-toggle').checked = enabled || false;
        });

        Settings.get('quietHours').then(enabled => {
            document.getElementById('quiet-hours-toggle').checked = enabled || false;
        });

        // Update theme selection
        Settings.get('theme').then(theme => {
            document.querySelectorAll('.theme-swatch').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.theme === (theme || 'ocean'));
            });
        });
    },

    async setTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        await Settings.set('theme', theme);

        document.querySelectorAll('.theme-swatch').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.theme === theme);
        });

        this.showToast(`🎨 ${theme.charAt(0).toUpperCase() + theme.slice(1)} theme applied`, 'success');
        this.vibrate(15);
    },

    async applyTheme() {
        const theme = await Settings.get('theme') || 'ocean';
        document.documentElement.setAttribute('data-theme', theme);
    },

    openAboutModal() {
        const modal = document.getElementById('about-modal');

        // Update stats
        document.getElementById('about-total-habits').textContent = HabitManager.habits.length;
        document.getElementById('about-days-active').textContent = this.getDaysActive();
        document.getElementById('about-level').textContent = Gamification.getCurrentLevel().name;

        modal.classList.remove('hidden');
    },

    getDaysActive() {
        if (HabitManager.completions.length === 0) return 0;
        const uniqueDates = [...new Set(HabitManager.completions.map(c => c.date))];
        return uniqueDates.length;
    },

    async shareApp() {
        const shareData = {
            title: 'HabitFlow',
            text: 'Transform your life with HabitFlow - the ultimate habit tracker!',
            url: window.location.href
        };

        if (navigator.share) {
            try {
                await navigator.share(shareData);
            } catch (err) {
                console.log('Share cancelled');
            }
        } else {
            // Fallback: copy link
            navigator.clipboard.writeText(window.location.href);
            this.showToast('📋 Link copied to clipboard!', 'success');
        }
    },

    exportJSON() {
        const data = {
            habits: HabitManager.habits,
            completions: HabitManager.completions,
            exportedAt: new Date().toISOString()
        };

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `habitflow-backup-${new Date().toISOString().split('T')[0]}.json`;
        a.click();
        URL.revokeObjectURL(url);

        this.showToast('📥 Data exported successfully!', 'success');
    },

    exportCSV() {
        let csv = 'Date,Habit,Category,Completed\n';

        for (const completion of HabitManager.completions) {
            const habit = HabitManager.habits.find(h => h.id === completion.habitId);
            if (!habit) continue;

            csv += `${completion.date},${habit.name},${habit.category},Yes\n`;
        }

        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `habitflow-data-${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
        URL.revokeObjectURL(url);

        this.showToast('📥 CSV exported successfully!', 'success');
    },

    async importData(file) {
        if (!file) return;

        try {
            const text = await file.text();
            const data = JSON.parse(text);

            if (!data.habits || !data.completions) {
                throw new Error('Invalid data format');
            }

            // Clear existing data
            await DB.clear('habits');
            await DB.clear('completions');

            // Import habits
            for (const habit of data.habits) {
                delete habit.id; // Let DB assign new IDs
                await DB.add('habits', habit);
            }

            // Import completions
            for (const completion of data.completions) {
                delete completion.id;
                await DB.add('completions', completion);
            }

            await this.render();
            this.showToast('✅ Data imported successfully!', 'success');
        } catch (err) {
            this.showToast('❌ Import failed: Invalid file', 'error');
            console.error(err);
        }
    },

    async clearAllData() {
        await DB.clear('habits');
        await DB.clear('completions');
        await DB.clear('achievements');

        HabitManager.habits = [];
        HabitManager.completions = [];

        this.render();
        this.showToast('🗑️ All data cleared', 'info');
    },

    showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;

        const icons = {
            success: '✅',
            error: '❌',
            info: 'ℹ️'
        };

        toast.innerHTML = `
            <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
            <span class="toast-message">${message}</span>
        `;

        container.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'slideInRight 0.3s ease reverse';
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    },

    showConfetti() {
        const canvas = document.getElementById('confetti-canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;

        const particles = [];
        const colors = ['#6366f1', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];

        for (let i = 0; i < 100; i++) {
            particles.push({
                x: Math.random() * canvas.width,
                y: Math.random() * canvas.height - canvas.height,
                vx: (Math.random() - 0.5) * 4,
                vy: Math.random() * 3 + 2,
                color: colors[Math.floor(Math.random() * colors.length)],
                size: Math.random() * 6 + 4
            });
        }

        function animate() {
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            particles.forEach((p, i) => {
                p.x += p.vx;
                p.y += p.vy;
                p.vy += 0.1;

                ctx.fillStyle = p.color;
                ctx.fillRect(p.x, p.y, p.size, p.size);

                if (p.y > canvas.height) {
                    particles.splice(i, 1);
                }
            });

            if (particles.length > 0) {
                requestAnimationFrame(animate);
            }
        }

        animate();
    },

    vibrate(duration) {
        if ('vibrate' in navigator) {
            navigator.vibrate(duration);
        }
    }
};

// ============================================
// 4. NOTIFICATIONS (scheduling + display)
// ============================================

const NotificationManager = {
    async hasPermission() {
        return 'Notification' in window && Notification.permission === 'granted';
    },

    async requestPermission() {
        if (!('Notification' in window)) {
            UI.showToast('Notifications not supported', 'error');
            return false;
        }

        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
            UI.showToast('✅ Notifications enabled!', 'success');
            this.scheduleAllReminders();
            return true;
        } else {
            UI.showToast('❌ Notifications denied', 'error');
            return false;
        }
    },

    async scheduleAllReminders() {
        for (const habit of HabitManager.habits) {
            await this.scheduleHabitReminder(habit);
        }
    },

    async scheduleHabitReminder(habit) {
        if (!await this.hasPermission()) return;

        // Register with service worker
        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({
                type: 'SCHEDULE_NOTIFICATION',
                habitId: habit.id,
                habitName: habit.name,
                reminderTime: habit.reminderTime
            });
        }
    },

    async showNotification(title, body, data = {}) {
        if (!await this.hasPermission()) return;

        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
            navigator.serviceWorker.controller.postMessage({
                type: 'SHOW_NOTIFICATION',
                title,
                body,
                data
            });
        } else {
            // Fallback
            new Notification(title, {
                body,
                icon: '/images/Notification.jpg',
                badge: '/images/Notification.jpg',
                data
            });
        }
    }
};

// ============================================
// 5. ANALYTICS (charts + insights)
// ============================================

const Analytics = {
    renderHeatmap() {
        const container = document.getElementById('heatmap');
        const today = new Date();
        const startDate = new Date(today);
        startDate.setDate(startDate.getDate() - 90); // Last 90 days

        const grid = document.createElement('div');
        grid.className = 'heatmap-grid';

        for (let i = 0; i < 91; i++) {
            const date = new Date(startDate);
            date.setDate(date.getDate() + i);
            const dateStr = date.toISOString().split('T')[0];

            const completionsOnDate = HabitManager.completions.filter(c => c.date === dateStr).length;
            const level = Math.min(Math.floor(completionsOnDate / 2), 4);

            const cell = document.createElement('div');
            cell.className = 'heatmap-cell';
            cell.setAttribute('data-level', level);
            cell.title = `${dateStr}: ${completionsOnDate} completions`;

            grid.appendChild(cell);
        }

        container.innerHTML = '';
        container.appendChild(grid);
    },

    renderTrendsChart() {
        const canvas = document.getElementById('trends-chart');
        const ctx = canvas.getContext('2d');

        // Get last 30 days data
        const labels = [];
        const data = [];
        const today = new Date();

        for (let i = 29; i >= 0; i--) {
            const date = new Date(today);
            date.setDate(date.getDate() - i);
            const dateStr = date.toISOString().split('T')[0];

            labels.push(date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));

            const completionsOnDate = HabitManager.completions.filter(c => c.date === dateStr).length;
            const totalHabits = HabitManager.habits.length || 1;
            const rate = Math.round((completionsOnDate / totalHabits) * 100);

            data.push(rate);
        }

        if (window.trendsChart) {
            window.trendsChart.destroy();
        }

        window.trendsChart = new Chart(ctx, {
            type: 'line',
            data: {
                labels,
                datasets: [{
                    label: 'Completion Rate (%)',
                    data,
                    borderColor: '#6366f1',
                    backgroundColor: 'rgba(99, 102, 241, 0.1)',
                    tension: 0.4,
                    fill: true
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                plugins: {
                    legend: {
                        display: false
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        max: 100
                    }
                }
            }
        });
    },

    renderWeekdayChart() {
        const canvas = document.getElementById('weekday-chart');
        const ctx = canvas.getContext('2d');

        const weekdayData = [0, 0, 0, 0, 0, 0, 0]; // Sun-Sat
        const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];

        for (const completion of HabitManager.completions) {
            const date = new Date(completion.date);
            const day = date.getDay();
            weekdayData[day]++;
            weekdayCounts[day]++;
        }

        // Calculate success rate per weekday
        const totalHabits = HabitManager.habits.length || 1;
        const successRates = weekdayData.map((count, i) => {
            if (weekdayCounts[i] === 0) return 0;
            return Math.round((count / (weekdayCounts[i] * totalHabits)) * 100);
        });

        if (window.weekdayChart) {
            window.weekdayChart.destroy();
        }

        window.weekdayChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
                datasets: [{
                    label: 'Success Rate (%)',
                    data: successRates,
                    backgroundColor: '#10b981'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: true,
                plugins: {
                    legend: {
                        display: false
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        max: 100
                    }
                }
            }
        });
    },

    renderInsights() {
        const container = document.getElementById('insights-list');

        const insights = [];

        // Best day insight
        const weekdayData = [0, 0, 0, 0, 0, 0, 0];
        for (const completion of HabitManager.completions) {
            const date = new Date(completion.date);
            weekdayData[date.getDay()]++;
        }
        const bestDayIndex = weekdayData.indexOf(Math.max(...weekdayData));
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        if (weekdayData[bestDayIndex] > 0) {
            insights.push({
                icon: '🎯',
                text: `Your best day is ${dayNames[bestDayIndex]} with ${weekdayData[bestDayIndex]} completions!`
            });
        }

        // Total completions
        const totalCompletions = HabitManager.completions.length;
        if (totalCompletions > 0) {
            insights.push({
                icon: '📈',
                text: `You've completed ${totalCompletions} habits total. Keep it up!`
            });
        }

        // Longest streak
        const longestStreak = Math.max(...HabitManager.habits.map(h => HabitManager.getLongestStreak(h.id)), 0);
        if (longestStreak > 0) {
            insights.push({
                icon: '🔥',
                text: `Your longest streak is ${longestStreak} days. Can you beat it?`
            });
        }

        // Current level
        const level = Gamification.getCurrentLevel();
        insights.push({
            icon: '🏆',
            text: `You're at ${level.name} level with ${HabitManager.getTotalPoints()} points!`
        });

        if (insights.length === 0) {
            container.innerHTML = '<p class="text-center" style="color: var(--text-secondary)">Complete more habits to see insights!</p>';
            return;
        }

        const html = insights.map(insight => `
            <div class="insight-card">
                <div class="insight-icon">${insight.icon}</div>
                <div class="insight-text">${insight.text}</div>
            </div>
        `).join('');

        container.innerHTML = html;
    },

    renderTopHabits() {
        const container = document.getElementById('top-habits');

        const habitStats = HabitManager.habits.map(habit => {
            const completions = HabitManager.completions.filter(c => c.habitId === habit.id).length;
            const streak = HabitManager.getStreak(habit.id);
            return { habit, completions, streak };
        });

        habitStats.sort((a, b) => b.completions - a.completions);
        const top3 = habitStats.slice(0, 3);

        if (top3.length === 0) {
            container.innerHTML = '<p class="text-center" style="color: var(--text-secondary)">No habits yet!</p>';
            return;
        }

        const html = top3.map((item, index) => `
            <div class="top-habit-card">
                <div class="top-habit-rank">${index + 1}</div>
                <div class="top-habit-icon" style="background: ${item.habit.color}20; color: ${item.habit.color}; width: 48px; height: 48px; border-radius: 12px; display: flex; align-items: center; justify-content: center; font-size: 24px;">
                    ${item.habit.icon}
                </div>
                <div class="top-habit-info">
                    <div class="top-habit-name">${item.habit.name}</div>
                    <div class="top-habit-rate">${item.completions} completions • 🔥${item.streak} streak</div>
                </div>
            </div>
        `).join('');

        container.innerHTML = html;
    }
};

// ============================================
// 6. GAMIFICATION (achievements + levels)
// ============================================

const Gamification = {
    achievements: [
        { id: 'beginner', name: 'Beginner', icon: '🔥', description: '3-day streak', requirement: 3 },
        { id: 'committed', name: 'Committed', icon: '🔥', description: '7-day streak', requirement: 7 },
        { id: 'dedicated', name: 'Dedicated', icon: '🔥', description: '30-day streak', requirement: 30 },
        { id: 'elite', name: 'Elite', icon: '🔥', description: '100-day streak', requirement: 100 },
        { id: 'legendary', name: 'Legendary', icon: '🔥', description: '365-day streak', requirement: 365 },
        { id: 'perfect_week', name: 'Perfect Week', icon: '⭐', description: '7 days 100%', requirement: 'perfect_week' },
        { id: 'early_bird', name: 'Early Bird', icon: '🌅', description: 'Complete before 6 AM (10x)', requirement: 'early_bird' },
        { id: 'night_owl', name: 'Night Owl', icon: '🌙', description: 'Complete after 10 PM (10x)', requirement: 'night_owl' },
        { id: 'comeback', name: 'Comeback Kid', icon: '💪', description: 'Recover broken streak', requirement: 'comeback' },
        { id: 'master', name: 'Habit Master', icon: '🎯', description: '10 habits at once', requirement: 'master' }
    ],

    levels: [
        { name: 'Bronze', icon: '🥉', min: 0, max: 499 },
        { name: 'Silver', icon: '🥈', min: 500, max: 1999 },
        { name: 'Gold', icon: '🥇', min: 2000, max: 4999 },
        { name: 'Platinum', icon: '💎', min: 5000, max: 9999 },
        { name: 'Diamond', icon: '💠', min: 10000, max: Infinity }
    ],

    async checkAchievements() {
        const unlockedAchievements = await DB.getAll('achievements');
        const unlockedIds = unlockedAchievements.map(a => a.id);

        for (const achievement of this.achievements) {
            if (unlockedIds.includes(achievement.id)) continue;

            let unlocked = false;

            // Check streak achievements
            if (typeof achievement.requirement === 'number') {
                const maxStreak = Math.max(...HabitManager.habits.map(h => HabitManager.getStreak(h.id)), 0);
                if (maxStreak >= achievement.requirement) {
                    unlocked = true;
                }
            }

            // Check perfect week
            if (achievement.requirement === 'perfect_week') {
                const last7Days = [];
                for (let i = 0; i < 7; i++) {
                    const date = new Date();
                    date.setDate(date.getDate() - i);
                    last7Days.push(date.toISOString().split('T')[0]);
                }

                const allComplete = last7Days.every(date => {
                    const completions = HabitManager.completions.filter(c => c.date === date).length;
                    return completions === HabitManager.habits.length;
                });

                if (allComplete && HabitManager.habits.length > 0) {
                    unlocked = true;
                }
            }

            // Check habit master
            if (achievement.requirement === 'master') {
                if (HabitManager.habits.length >= 10) {
                    unlocked = true;
                }
            }

            if (unlocked) {
                await this.unlockAchievement(achievement);
            }
        }
    },

    async unlockAchievement(achievement) {
        await DB.add('achievements', {
            id: achievement.id,
            unlockedAt: new Date().toISOString(),
            seen: false
        });

        UI.showToast(`🎉 Achievement unlocked: ${achievement.name}!`, 'success');
        UI.showConfetti();
        UI.vibrate(50);

        // Show notification
        NotificationManager.showNotification(
            '🎉 Achievement Unlocked!',
            `${achievement.name}: ${achievement.description}`,
            { type: 'achievement' }
        );
    },

    getCurrentLevel() {
        const points = HabitManager.getTotalPoints();
        return this.levels.find(l => points >= l.min && points <= l.max) || this.levels[0];
    },

    getNextLevel() {
        const currentLevel = this.getCurrentLevel();
        const currentIndex = this.levels.indexOf(currentLevel);
        return this.levels[currentIndex + 1] || currentLevel;
    },

    renderLevel() {
        const points = HabitManager.getTotalPoints();
        const currentLevel = this.getCurrentLevel();
        const nextLevel = this.getNextLevel();

        document.getElementById('level-badge').textContent = currentLevel.icon;
        document.getElementById('level-name').textContent = currentLevel.name;
        document.getElementById('level-points').textContent = `${points} / ${nextLevel.min} points`;

        const progress = ((points - currentLevel.min) / (nextLevel.min - currentLevel.min)) * 100;
        document.getElementById('level-progress').style.width = `${Math.min(progress, 100)}%`;
    },

    async renderAchievements() {
        const container = document.getElementById('achievements-grid');
        const unlockedAchievements = await DB.getAll('achievements');
        const unlockedIds = unlockedAchievements.map(a => a.id);

        const html = this.achievements.map(achievement => {
            const unlocked = unlockedIds.includes(achievement.id);
            return `
                <div class="achievement-badge ${unlocked ? 'unlocked' : 'locked'}" title="${achievement.description}">
                    <div class="achievement-icon">${achievement.icon}</div>
                    <div class="achievement-name">${achievement.name}</div>
                </div>
            `;
        }).join('');

        container.innerHTML = html;
    },

    renderDailyChallenge() {
        const challenges = [
            'Complete all habits before 8 PM',
            'Finish 3 habits before noon',
            'Maintain all streaks today',
            'Complete habits in under 2 hours',
            'Beat yesterday\'s completion time'
        ];

        const challenge = challenges[new Date().getDay() % challenges.length];
        document.getElementById('daily-challenge').textContent = challenge;
    }
};

// ============================================
// 7. SETTINGS (persistent storage)
// ============================================

const Settings = {
    async get(key) {
        const setting = await DB.get('settings', key);
        return setting ? setting.value : null;
    },

    async set(key, value) {
        await DB.update('settings', { key, value });
    }
};

// ============================================
// 8. PWA INSTALLATION
// ============================================

let deferredPrompt;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;

    // Show install banner
    const banner = document.getElementById('install-banner');
    banner.classList.remove('hidden');

    document.getElementById('install-btn').addEventListener('click', async () => {
        if (!deferredPrompt) return;

        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;

        if (outcome === 'accepted') {
            UI.showToast('✅ App installed successfully!', 'success');
        }

        deferredPrompt = null;
        banner.classList.add('hidden');
    });

    document.getElementById('install-close').addEventListener('click', () => {
        banner.classList.add('hidden');
    });
});

// ============================================
// 9. SERVICE WORKER REGISTRATION
// ============================================

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
        .then(registration => {
            console.log('Service Worker registered:', registration);
        })
        .catch(error => {
            console.log('Service Worker registration failed:', error);
        });

    // Listen for messages from service worker
    navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data.type === 'NOTIFICATION_CLICKED') {
            // Handle notification click
            const habitId = event.data.habitId;
            if (habitId) {
                HabitManager.toggleCompletion(habitId);
                UI.render();
            }
        }
    });
}

// ============================================
// 10. INITIALIZATION
// ============================================

async function init() {
    try {
        await DB.init();
        await HabitManager.loadHabits();
        UI.init();

        // Check for notification permission
        if (await NotificationManager.hasPermission()) {
            await Settings.set('notificationsEnabled', true);
            NotificationManager.scheduleAllReminders();
        }

        console.log('HabitFlow initialized successfully! 🚀');
    } catch (error) {
        console.error('Initialization error:', error);
        UI.showToast('❌ Failed to initialize app', 'error');
    }
}

// Start the app when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}