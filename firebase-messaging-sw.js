importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.7.1/firebase-messaging-compat.js');

const isDevEnvironment = self.location.hostname.includes('academy-dev-ten.vercel.app');

const firebaseConfig = isDevEnvironment
    ? {
        apiKey: "AIzaSyDKmVlPqObDsBElz2Ezbk3lsARAXkvtIIY",
        authDomain: "academy-dev-4e9e4.firebaseapp.com",
        projectId: "academy-dev-4e9e4",
        storageBucket: "academy-dev-4e9e4.firebasestorage.app",
        messagingSenderId: "604240090380",
        appId: "1:604240090380:web:d281b9dbc40641341c6529"
    }
    : {
        apiKey: "AIzaSyDuuYHwmSW0UV1TO3gDGyETrvOimE7iGLs",
        authDomain: "physique-58073.firebaseapp.com",
        projectId: "physique-58073",
        storageBucket: "physique-58073.firebasestorage.app",
        messagingSenderId: "744073429659",
        appId: "1:744073429659:web:0859514e70482543d13c3e"
    };

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();
const APP_ORIGIN = self.location.origin;

messaging.onBackgroundMessage((payload) => {
    const notificationTitle = payload?.notification?.title || 'أكاديمية حمانة';
    const notificationOptions = {
        body: payload?.notification?.body || '',
        icon: '/icon.png',
        badge: '/icon.png',
        dir: 'rtl',
        // 💡 حفظ الرابط المخفي داخل الإشعار حسب البيئة الحالية
        data: {
            url: payload?.data?.url || `${APP_ORIGIN}/`
        }
    };
    self.registration.showNotification(notificationTitle, notificationOptions);
});

// 💡 برمجة ما يحدث عند النقر على الإشعار
self.addEventListener('notificationclick', function(event) {
    event.notification.close(); // إغلاق الإشعار من الشاشة
    const urlToOpen = event.notification?.data?.url || `${APP_ORIGIN}/`;

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
            for (let i = 0; i < windowClients.length; i++) {
                const client = windowClients[i];
                if (client.url === urlToOpen && 'focus' in client) return client.focus();
            }
            if (clients.openWindow) return clients.openWindow(urlToOpen);
        })
    );
});
