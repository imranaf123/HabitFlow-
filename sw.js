// ============================================
// HABITFLOW PWA - SERVICE WORKER
// Handles offline caching and notifications
// ============================================

const CACHE_NAME = 'habitflow-v1';
const urlsToCache = [
    '/',
    '/index.html',
    '/style.css',
    '/app.js',
    '/manifest.json',
    '/images/HabitFlow.jpg',
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js'
];

// Install event - cache all assets
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('Opened cache');
                return cache.addAll(urlsToCache);
            })
            .then(() => self.skipWaiting())
    );
});

// Activate event - clean up old caches
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== CACHE_NAME) {
                        console.log('Deleting old cache:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// Fetch event - serve from cache, fallback to network
self.addEventListener('fetch', (event) => {
    event.respondWith(
        caches.match(event.request)
            .then((response) => {
                // Cache hit - return response
                if (response) {
                    return response;
                }

                // Clone the request
                const fetchRequest = event.request.clone();

                return fetch(fetchRequest).then((response) => {
                    // Check if valid response
                    if (!response || response.status !== 200 || response.type !== 'basic') {
                        return response;
                    }

                    // Clone the response
                    const responseToCache = response.clone();

                    caches.open(CACHE_NAME)
                        .then((cache) => {
                            cache.put(event.request, responseToCache);
                        });

                    return response;
                });
            })
            .catch(() => {
                // Return offline page if available
                return caches.match('/index.html');
            })
    );
});

// Notification scheduling
const scheduledNotifications = new Map();

self.addEventListener('message', (event) => {
    if (event.data.type === 'SCHEDULE_NOTIFICATION') {
        scheduleHabitReminder(event.data);
    } else if (event.data.type === 'SHOW_NOTIFICATION') {
        showNotification(event.data.title, event.data.body, event.data.data);
    }
});

function scheduleHabitReminder(data) {
    const { habitId, habitName, reminderTime } = data;

    // Parse reminder time (HH:MM)
    const [hours, minutes] = reminderTime.split(':').map(Number);

    // Calculate next reminder time
    const now = new Date();
    const reminderDate = new Date();
    reminderDate.setHours(hours, minutes, 0, 0);

    // If time has passed today, schedule for tomorrow
    if (reminderDate <= now) {
        reminderDate.setDate(reminderDate.getDate() + 1);
    }

    const delay = reminderDate - now;

    // Clear existing timeout if any
    if (scheduledNotifications.has(habitId)) {
        clearTimeout(scheduledNotifications.get(habitId));
    }

    // Schedule notification
    const timeoutId = setTimeout(() => {
        showNotification(
            '🌅 Time for your habit!',
            `Don't forget: ${habitName}`,
            { habitId, type: 'reminder' }
        );

        // Reschedule for next day
        scheduleHabitReminder(data);
    }, delay);

    scheduledNotifications.set(habitId, timeoutId);
}

function showNotification(title, body, data = {}) {
    const options = {
        body,
        icon: '/images/HabitFlow.jpg',
        badge: '/images/HabitFlow.jpg',
        vibrate: [200, 100, 200],
        data,
        actions: [
            { action: 'complete', title: 'Mark Done' },
            { action: 'snooze', title: 'Snooze 1hr' }
        ],
        tag: data.habitId ? `habit-${data.habitId}` : 'habitflow',
        requireInteraction: true
    };

    self.registration.showNotification(title, options);
}

// Handle notification clicks
self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    if (event.action === 'complete') {
        // Mark habit as complete
        event.waitUntil(
            clients.matchAll({ type: 'window' }).then((clientList) => {
                // Send message to all open clients
                clientList.forEach((client) => {
                    client.postMessage({
                        type: 'NOTIFICATION_CLICKED',
                        action: 'complete',
                        habitId: event.notification.data.habitId
                    });
                });

                // Open app if no clients
                if (clientList.length === 0) {
                    return clients.openWindow('/');
                }
            })
        );
    } else if (event.action === 'snooze') {
        // Reschedule notification for 1 hour later
        setTimeout(() => {
            showNotification(
                event.notification.title,
                event.notification.body,
                event.notification.data
            );
        }, 3600000); // 1 hour
    } else {
        // Default action - open app
        event.waitUntil(
            clients.matchAll({ type: 'window' }).then((clientList) => {
                if (clientList.length > 0) {
                    return clientList[0].focus();
                }
                return clients.openWindow('/');
            })
        );
    }
});

// Background sync for offline actions
self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-habits') {
        event.waitUntil(syncHabits());
    }
});

async function syncHabits() {
    // Sync any pending changes when back online
    console.log('Syncing habits...');
}

// Push notifications (for future enhancement)
self.addEventListener('push', (event) => {
    const data = event.data ? event.data.json() : {};
    const title = data.title || 'HabitFlow';
    const body = data.body || 'You have a new notification';

    event.waitUntil(
        self.registration.showNotification(title, {
            body,
            icon: '/images/HabitFlow.jpg',
            badge: '/images/HabitFlow.jpg',
            data: data.data || {}
        })
    );
});

console.log('Service Worker loaded successfully! 🚀');