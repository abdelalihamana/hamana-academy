import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, setDoc, getDoc, collection, onSnapshot, updateDoc, deleteDoc, increment, writeBatch, query, limit, orderBy, getDocs, where, startAfter, startAt, documentId, getCountFromServer, deleteField } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { getMessaging, getToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-messaging.js";
// أول فتح بعد التحديث: قد تظهر صفحة قديمة محفوظة في الجهاز، فنمسحها ونعيد التحميل مرة واحدة
try {
    if (!document.querySelector('script[src="live-chat.js"]') && !sessionStorage.getItem('pageRefreshed')) {
        sessionStorage.setItem('pageRefreshed', '1');
        (window.caches ? caches.keys().then(keys => Promise.all(keys.map(key => caches.delete(key)))) : Promise.resolve())
            .finally(() => window.location.reload());
    }
} catch (e) {
    console.error('Refresh:', e);
}

const isDevEnvironment = window.location.hostname.includes('academy-dev-ten.vercel.app');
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
      appId: "1:744073429659:web:0859514e70482543d13c3e",
      measurementId: "G-D6BHHHVBX6"
    };

const VAPID_KEY = isDevEnvironment
  ? 'BPEIqTJE6bqKbQknjv9rY4SyGs-5EqZsfGNJQliXGLWc-CevCwAFbHx8JewbW0LhQmsph8Ekz5pezFK-dXpLzzw'
  : 'BFeVwyUeWeWblK96PzTYLSLzV_mHh0So_WcdUQQEQgxxSNgvJ7hDjPE9KtGX90pTG1VbHR0Vr_icqYQG8EtLi14';

const APP_ORIGIN = window.location.origin;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// --- إعدادات الإشعارات (Firebase Messaging) ---
let messaging = null;
isSupported().then((supported) => {
    if (supported) {
        messaging = getMessaging(app);
        onMessage(messaging, (payload) => {
            console.log("Message received. ", payload);
            if (typeof window.showToast === 'function') {
                window.showToast(`🔔 ${payload.notification.title}`, "success");
            }
        });
    }
}).catch(err => console.error("Error checking messaging support:", err));

window.enableNotifications = async () => {
    if (!messaging) return window.showToast("عذراً، متصفحك أو هاتفك لا يدعم نظام الإشعارات هذا.", "error");

    const userRef = doc(usersCol, window.currentUserRecord.username);

    // 💡 إذا كانت الإشعارات مفعلة بالفعل ويريد التلميذ إلغاءها
    if (window.currentUserRecord.fcmToken) {
        if (!await confirmAction("هل أنت متأكد من إيقاف الإشعارات على هذا الجهاز؟")) return;
        
        try {
            // مسح التوكن من قاعدة البيانات ليتم استثناؤه من الإرسال
            await updateDoc(userRef, { fcmToken: '' });
            window.currentUserRecord.fcmToken = '';
            window.showToast("تم إيقاف الإشعارات بنجاح 🔕", "success");
            window.openSettings(); // تحديث شكل الزر فوراً ليصبح برتقالياً
        } catch (error) {
            window.showToast("حدث خطأ أثناء إيقاف الإشعارات.", "error");
        }
        return; // الخروج من الدالة
    }

    // 💡 إذا لم تكن مفعلة ويريد تفعيلها
    try {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
            window.showToast("جاري ربط هاتفك بخوادم الإشعارات...", "success");
            
            const token = await getToken(messaging, { 
    vapidKey: VAPID_KEY 
});
            
            if (token && window.currentUserRecord) {
                await updateDoc(userRef, { fcmToken: token });
                window.currentUserRecord.fcmToken = token;
                window.showToast("تم تفعيل الإشعارات بنجاح! 🎉", "success");
                window.openSettings(); // تحديث شكل الزر فوراً ليصبح أحمراً
            }
        } else {
            window.showToast("لقد قمت برفض صلاحية الإشعارات.", "error");
        }
    } catch (error) {
        console.error("Notification Error:", error);
        window.showToast("حدث خطأ أثناء محاولة تفعيل الإشعارات.", "error");
    }
};

const usersCol = collection(db, 'physics_db', 'public', 'profiles');
const leaderboardCol = collection(db, 'physics_db', 'public', 'leaderboard');
const programCol = collection(db, 'physics_db', 'public', 'curriculum');
const chatsPath = 'physics_db/public/chats';

// 🏆 دالة مزامنة مستند التلميذ في لوحة الشرف العامة (البيانات غير الحساسة فقط)
const syncStudentLeaderboard = async (username, data) => {
    if (!username || !data || data.role === 'admin') return;
    const lbRef = doc(leaderboardCol, username);
    try {
        if (data.approved === true) {
            await setDoc(lbRef, {
                displayName: username.replace(/_/g, ' '),
                level: data.level || '',
                xp: typeof data.xp === 'number' ? data.xp : 0,
                approved: true
            });
        } else {
            await deleteDoc(lbRef);
        }
    } catch (e) {
        console.error("Leaderboard Sync Error:", e);
    }
};


const XP_PER_ITEM = 10;
let isAuthReady = false;
window.GAS_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbw7PlP7w7PrgKmKTf_mHXJAvcYQhQx6kwY0UshTo4deQHHdjHpzjmq1jtKdy2TOhxlH/exec";
window.currentUserRecord = null;
window.originalAdminRecord = null; 

let unsubscribeProgram = null;
let unsubscribeUsers = null;
let unsubscribeStudentData = null;
let unsubscribeChat = null;
let unsubscribeChatMeta = null;

window.activeChatUser = null; 
window.currentSections = [];
window.currentUpdates = []; 
window.currentLiveUrl = "";
window.currentEditParams = null; 
window.highlightedLessonTitle = null; 

// --- نظام الذاكرة الذكية المدمج (الاسترجاع) ---
window.adminContentStep = sessionStorage.getItem('adminContentStep') || 'parts'; 
window.adminActivePart = sessionStorage.getItem('adminActivePart') || null;
window.adminActiveYear = JSON.parse(sessionStorage.getItem('adminActiveYear')) || {}; 
window.adminActiveBranch = JSON.parse(sessionStorage.getItem('adminActiveBranch')) || {}; 
window.studentViewMode = sessionStorage.getItem('studentViewMode') || 'grid'; 
window.studentActiveBranchTab = sessionStorage.getItem('studentActiveBranchTab') || null;

window.addEventListener('load', () => {
    setTimeout(() => {
        let savedSection = sessionStorage.getItem('activeAdminSection');
        if (savedSection && typeof window.openAdminSection === 'function' && window.currentUserRecord && window.currentUserRecord.role === 'admin') {
            window.openAdminSection(savedSection);
        }
    }, 1500);
});
// ----------------------------------------------

window.adminMainFilter = 'all'; 
window.adminSubFilter = 'all'; 
window.adminUsersList = [];
window.adminChatsData = {};
window.allStudentsProgress = []; 

window.tempAdminCode = null;
window.tempAdminData = null;
window.tempAdminUsername = null;

window.adminCurrentPage = 1;
window.adminPageCursors = [];
window.adminLastVisible = null;
window.adminFirstVisible = null;
let lastRenderState = null; 

// ==========================================
// 🔙 نظام التنقل الذكي بزر العودة للهاتف (History API)
// ==========================================
window.addEventListener('popstate', (event) => {
    const state = event.state;
    let modalClosed = false;
    const modals = [
        { id: 'embed-modal', closeFn: window.closeEmbedModal },
        { id: 'live-room', closeFn: window.closeLiveRoom },
        { id: 'chat-modal', closeFn: window.closeChat },
        { id: 'settings-modal', closeFn: window.closeSettings },
        { id: 'confirm-modal', closeFn: (val) => { if(window.closeConfirm) window.closeConfirm(false); } }
    ];
    
    modals.forEach(m => {
        const el = document.getElementById(m.id);
        if (el && el.classList.contains('flex')) {
            m.closeFn(true);
            modalClosed = true;
        }
    });
    if (modalClosed) return; 

    if (!state) {
        if (window.currentUserRecord) {
            history.replaceState({ screen: window.currentUserRecord.role === 'admin' ? 'admin-screen' : 'app-screen' }, "");
        }
        return;
    }

    if ((state.screen === 'landing-screen' || state.screen === 'auth-screen') && window.currentUserRecord) {
        history.pushState({ screen: window.currentUserRecord.role === 'admin' ? 'admin-screen' : 'app-screen' }, "");
        return;
    }

    if (state.screen) {
        switchScreen(state.screen, false); 
    }
    
    if (state.screen === 'auth-screen' && state.isRegistering !== undefined) {
        if (window.isRegistering !== state.isRegistering) window.toggleAuthMode(false);
    }

    if (state.screen === 'admin-screen') {
        if (state.section === 'accounts') window.openAdminSection('accounts', false);
        else if (state.section === 'dashboard') window.returnToAdminDashboard(false);
        else if (state.section === 'content') {
            document.getElementById('admin-accounts-section').classList.add('hidden');
            document.getElementById('admin-accounts-section').classList.remove('flex');
            document.getElementById('admin-content-section').classList.remove('hidden');
            document.getElementById('admin-content-section').classList.add('block');
            document.getElementById('admin-dashboard-grid').classList.add('hidden');
            
            if (state.adminStep) window.adminContentStep = state.adminStep;
            if (state.adminActivePart) window.adminActivePart = state.adminActivePart;
            if (state.adminActiveYear) window.adminActiveYear = state.adminActiveYear;
            if (state.adminActiveBranch) window.adminActiveBranch = state.adminActiveBranch;
            
            window.renderProgramUI(window.currentSections, 'admin-program-view', true, false);
        }
    }

    if (state.screen === 'app-screen') {
        if (state.studentMode) {
            window.studentViewMode = state.studentMode;
            if (state.studentActiveBranchTab) window.studentActiveBranchTab = state.studentActiveBranchTab;
            window.renderProgramUI(window.currentSections, 'student-program-view', false, false);
        }
    }
});

let pomodoroTime = 45 * 60; 
let pomodoroInterval = null;
let isPomodoroRunning = false;
let isStudySession = true; 

window.initPomodoro = () => {
    if (!window.currentUserRecord) return;
    const user = window.currentUserRecord.username;
    const savedState = localStorage.getItem(`pomodoro_${user}`);
    
    if (pomodoroInterval) clearInterval(pomodoroInterval);
    
    if (savedState) {
        const state = JSON.parse(savedState);
        isStudySession = state.isStudySession;
        isPomodoroRunning = state.isRunning;
        
        if (isPomodoroRunning && state.endTime) {
            const now = Date.now();
            const diff = Math.floor((state.endTime - now) / 1000);
            if (diff > 0) {
                pomodoroTime = diff;
                window.startPomodoroTick();
            } else {
                window.handlePomodoroEnd(true);
            }
        } else {
            pomodoroTime = state.remainingTime;
        }
    } else {
        pomodoroTime = 45 * 60;
        isStudySession = true;
        isPomodoroRunning = false;
    }
    window.updatePomodoroUI();
};

window.savePomodoroState = () => {
    if (!window.currentUserRecord) return;
    const user = window.currentUserRecord.username;
    const state = {
        isRunning: isPomodoroRunning,
        isStudySession: isStudySession,
        remainingTime: pomodoroTime,
        endTime: isPomodoroRunning ? Date.now() + pomodoroTime * 1000 : null
    };
    localStorage.setItem(`pomodoro_${user}`, JSON.stringify(state));
};

window.updatePomodoroUI = () => {
    const minutes = Math.floor(pomodoroTime / 60);
    const seconds = pomodoroTime % 60;
    const displayStr = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    
    const timerEl = document.getElementById('pomodoro-timer-display');
    if (timerEl) timerEl.innerText = displayStr;

    const titleEl = document.getElementById('pomodoro-status-title');
    if (titleEl) titleEl.innerText = isStudySession ? "وقت التركيز" : "وقت الراحة";

    const btn = document.getElementById('pomodoro-toggle-btn');
    if (btn) {
        if (isPomodoroRunning) {
            btn.innerHTML = '<i class="ph-fill ph-pause"></i>';
            btn.className = "w-12 h-12 bg-amber-400 text-slate-900 hover:bg-amber-50 rounded-xl text-xl transition shadow-sm flex items-center justify-center shrink-0";
        } else {
            btn.innerHTML = '<i class="ph-fill ph-play"></i>';
            btn.className = "w-12 h-12 bg-white text-blue-700 hover:bg-blue-50 rounded-xl text-xl transition shadow-sm flex items-center justify-center shrink-0";
        }
    }
};

window.startPomodoroTick = () => {
    if (pomodoroInterval) clearInterval(pomodoroInterval);
    pomodoroInterval = setInterval(() => {
        if (pomodoroTime > 0) {
            pomodoroTime--;
            const minutes = Math.floor(pomodoroTime / 60);
            const seconds = pomodoroTime % 60;
            const timerEl = document.getElementById('pomodoro-timer-display');
            if (timerEl) timerEl.innerText = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
            if (pomodoroTime % 5 === 0) window.savePomodoroState();
        } else {
            window.handlePomodoroEnd(false);
        }
    }, 1000);
};

window.handlePomodoroEnd = (offline) => {
    clearInterval(pomodoroInterval);
    isPomodoroRunning = false;
    
    if (isStudySession) {
        if(!offline) { showToast("انتهت جلسة الدراسة! وقت الراحة الآن ☕ (15 دقيقة)", "success"); window.fireConfetti(); }
        pomodoroTime = 15 * 60;
        isStudySession = false;
    } else {
        if(!offline) { showToast("انتهت استراحة الراحة! فلنرجع للتركيز والدراسة 🚀", "success"); }
        pomodoroTime = 45 * 60;
        isStudySession = true;
    }
    window.savePomodoroState();
    window.updatePomodoroUI();
};

window.togglePomodoro = () => {
    if (isPomodoroRunning) {
        clearInterval(pomodoroInterval);
        isPomodoroRunning = false;
        window.savePomodoroState();
        window.updatePomodoroUI();
    } else {
        isPomodoroRunning = true;
        window.savePomodoroState();
        window.updatePomodoroUI();
        window.startPomodoroTick();
    }
};

window.resetPomodoro = () => {
    clearInterval(pomodoroInterval);
    isPomodoroRunning = false;
    isStudySession = true;
    pomodoroTime = 45 * 60;
    window.savePomodoroState();
    window.updatePomodoroUI();
};

window.convertUrlToEmbed = (url) => {
    if (!url) return '';
    let ytRegex = /(?:youtube\.com\/(?:watch\?v=|live\/|shorts\/)|youtu\.be\/)([^&?/]+)/i;
    let matchYt = url.match(ytRegex);
    if (matchYt && matchYt[1]) {
        return `https://www.youtube.com/embed/${matchYt[1]}?rel=0&modestbranding=1&autoplay=1`;
    }
    let driveRegex = /(?:drive\.google\.com\/file\/d\/|drive\.google\.com\/open\?id=)([^/&?]+)/i;
    let matchDrive = url.match(driveRegex);
    if (matchDrive && matchDrive[1]) {
        return `https://drive.google.com/file/d/${matchDrive[1]}/preview`;
    }
    return url; 
};

window.getDownloadUrl = (url) => {
    if (!url) return null;
    let driveRegex = /(?:drive\.google\.com\/file\/d\/|drive\.google\.com\/open\?id=)([^/&?]+)/i;
    let matchDrive = url.match(driveRegex);
    if (matchDrive && matchDrive[1]) {
        return `https://drive.google.com/uc?export=download&id=${matchDrive[1]}`;
    }
    return null; 
};

window.openEmbedModal = (url) => {
    const embedUrl = window.convertUrlToEmbed(url);
    const downloadUrl = window.getDownloadUrl(url);
    const modal = document.getElementById('embed-modal');
    const iframe = document.getElementById('embed-iframe');
    const extBtn = document.getElementById('embed-external-btn');
    const dlBtn = document.getElementById('embed-download-btn');
    const statusText = document.getElementById('embed-status-text');

    statusText.innerText = 'جاري التحميل...';
    extBtn.href = url; 
    iframe.src = embedUrl;

    if (downloadUrl) {
        dlBtn.href = downloadUrl;
        dlBtn.classList.remove('hidden');
        dlBtn.classList.add('flex');
    } else {
        dlBtn.classList.add('hidden');
        dlBtn.classList.remove('flex');
    }

    history.pushState({ ...history.state, modalOpen: 'embed-modal' }, "");

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.style.overflow = 'hidden'; 
};

window.closeEmbedModal = (isFromPopState = false) => {
    const modal = document.getElementById('embed-modal');
    const iframe = document.getElementById('embed-iframe');
    if(modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
    if(iframe) iframe.src = ''; 
    document.body.style.overflow = ''; 
    
    if (!isFromPopState && history.state && history.state.modalOpen === 'embed-modal') {
        history.back();
    }
};

window.updateLiveStreamUI = (url, target = 'all') => {
    const studentBanner = document.getElementById('student-live-banner');
    const adminStatus = document.getElementById('admin-live-status-text');
    const adminInput = document.getElementById('admin-live-url');
    const adminSelect = document.getElementById('admin-live-level');

    if (url && url.trim() !== "") {
        if (studentBanner) {
            studentBanner.classList.remove('hidden');
            studentBanner.classList.add('flex');
        }
        if (adminStatus) {
            let targetName = target === 'all' ? 'جميع المستويات' : (levelNames[target] || target);
            adminStatus.innerHTML = `<span class="text-red-500 font-black flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-red-500 animate-ping"></span> البث شغال حالياً (${targetName})</span>`;
        }
        if (adminInput) adminInput.value = url;
        if (adminSelect) adminSelect.value = target;
    } else {
        if (studentBanner) {
            studentBanner.classList.add('hidden');
            studentBanner.classList.remove('flex');
        }
        if (adminStatus) {
            adminStatus.innerText = 'لا يوجد بث حالياً';
        }
        if (adminInput) adminInput.value = "";
        if (adminSelect) adminSelect.value = "all";
    }
};
// الإشعارات عبر الخادم: للأستاذ فقط (يُرفق رمز دخوله)
const sendPush = async (payload) => {
    const response = await fetch('/api/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
        body: JSON.stringify(payload)
    });
    if (!response.ok) throw new Error(`notify ${response.status}`);
};

window.startLiveStream = async () => {
    const url = document.getElementById('admin-live-url').value.trim();
    const targetSelect = document.getElementById('admin-live-level');
    const targetLevel = targetSelect ? targetSelect.value : 'all';

    if (!url) return showToast("يرجى إدخال رابط البث أولاً", "error");
    if (!url.startsWith('http')) return showToast("الرابط غير صحيح، تأكد أنه يبدأ بـ http", "error");
    
    try {
        // 1. تحديث قاعدة البيانات لإظهار اللافتة الحمراء للتلاميذ
        const liveSessionId = await window.prepareLiveRoom();
        await updateDoc(doc(programCol, 'meta'), { 
            liveStreamUrl: url,
            liveStreamTarget: targetLevel,
            liveSessionId: liveSessionId
        });

        // 2. جلب مفاتيح الهواتف (تصفية محلية آمنة 100%)
        const snap = await getDocs(query(usersCol, where('role', '==', 'student')));
        let fcmTokens = [];
        
        snap.forEach(userDoc => {
            const data = userDoc.data();
            if (data.approved === true && data.fcmToken) {
                if (targetLevel === 'all' || data.level === targetLevel) {
                    fcmTokens.push(data.fcmToken);
                }
            }
        });

        // 3. إرسال الإشعار
        if (fcmTokens.length > 0) {
            try {
                await sendPush({
                        title: '🔴 بث مباشر جديد',
                        body: 'الأستاذ في بث مباشر الآن! انقر هنا للالتحاق.',
                        tokens: fcmTokens,
                        url: `${APP_ORIGIN}/`
                    });
                showToast(`تم إطلاق البث وتنبيه ${fcmTokens.length} تلميذ 🔴`, "success");
            } catch (err) {
                console.error(err);
                showToast("تم إطلاق البث ولكن فشل إرسال الإشعارات", "warning");
            }
        } else {
            showToast("تم إطلاق البث بنجاح (لا يوجد تلاميذ لديهم إشعارات مفعلة)", "success");
        }

        // تفريغ الرابط لتسهيل إضافة بث قادم
        document.getElementById('admin-live-url').value = '';

    } catch (e) {
        console.error(e);
        showToast("حدث خطأ أثناء إطلاق البث", "error");
    }
};
window.stopLiveStream = async () => {
    if (!window.currentLiveUrl) return;
    if(await confirmAction("هل أنت متأكد من إنهاء البث وإخفاء الزر عن التلاميذ؟")) {
        try {
            await updateDoc(doc(programCol, 'meta'), { liveStreamUrl: "", liveStreamTarget: "all" });
            showToast("تم إنهاء البث وإخفاء الزر بنجاح", "success");
        } catch (e) {
            console.error(e);
            showToast("حدث خطأ", "error");
        }
    }
};

window.openLiveStream = () => {
    if (window.currentLiveUrl) window.openLiveRoom();
};

const levelNames = {
    "m_y1": "الأولى متوسط", "m_y2": "الثانية متوسط", "m_y3": "الثالثة متوسط", "m_y4": "الرابعة متوسط",
    "h_y1": "أولى ثانوي", "h_y2": "الثانية ثانوي", "h_y3": "الثالثة ثانوي"
};

const gridColors = [
    'from-red-500 to-rose-600 shadow-red-500/40 text-white',
    'from-orange-500 to-amber-600 shadow-orange-500/40 text-white',
    'from-yellow-400 to-yellow-500 shadow-yellow-500/40 text-slate-800', 
    'from-emerald-400 to-teal-500 shadow-emerald-500/40 text-white',
    'from-blue-500 to-indigo-600 shadow-blue-500/40 text-white',
    'from-indigo-500 to-violet-600 shadow-indigo-500/40 text-white',
    'from-purple-500 to-fuchsia-600 shadow-purple-500/40 text-white'
];

const getStudentBadge = (xp) => {
    if (xp >= 500) return { name: 'عالم (أينشتاين)', icon: '<i class="ph-fill ph-atom"></i>', cls: 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-400 border-purple-200 dark:border-purple-800' };
    if (xp >= 200) return { name: 'باحث', icon: '<i class="ph-fill ph-microscope"></i>', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800' };
    if (xp >= 50) return { name: 'مكتشف', icon: '<i class="ph-fill ph-compass"></i>', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800' };
    return { name: 'مبتدئ', icon: '<i class="ph-fill ph-student"></i>', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700' };
};

const checkAndUpdateStreak = async (userRef, userData) => {
    if (userData.role === 'admin') return;

    const today = new Date().toLocaleDateString('en-CA'); 
    let lastLogin = userData.lastLoginDate;
    let currentStreak = userData.streak || 0;
    let needsUpdate = false;

    if (lastLogin !== today) {
        if (!lastLogin) {
            currentStreak = 1;
        } else {
            let lastDate = new Date(lastLogin);
            let currDate = new Date(today);
            let diffTime = Math.abs(currDate - lastDate);
            let diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

            if (diffDays === 1) {
                currentStreak += 1;
                showToast(`شعلة الحماس تزداد! 🔥 يومك الـ ${currentStreak} متتالٍ!`, "success");
            } else if (diffDays > 1) {
                currentStreak = 1;
                showToast("لقد فقدت شعلة الحماس بغيابك، ابدأ من جديد اليوم! 🔥", "error");
            }
        }
        needsUpdate = true;
    }

    if (needsUpdate) {
        await updateDoc(userRef, { lastLoginDate: today, streak: currentStreak });
        window.currentUserRecord.lastLoginDate = today;
        window.currentUserRecord.streak = currentStreak;
    }

    const streakEl = document.getElementById('student-streak-count');
    if (streakEl) streakEl.innerText = currentStreak;
};

// ==========================================
// 🛡️ دالة نافذة التأكيد
// ==========================================
window.closeConfirm = null;
const confirmAction = (msg) => {
    return new Promise((resolve) => {
        const msgEl = document.getElementById('confirm-message');
        if (msgEl) msgEl.innerText = msg;
        
        const modal = document.getElementById('confirm-modal');
        if (!modal) {
            resolve(window.confirm(msg));
            return;
        }
        
        modal.classList.remove('hidden'); 
        modal.classList.add('flex');
        history.pushState({ ...history.state, modalOpen: 'confirm-modal' }, "");
        
        window.closeConfirm = (isConfirmed) => {
            modal.classList.add('hidden'); 
            modal.classList.remove('flex');
            resolve(isConfirmed);
        };
    });
};

window.openAdminSection = (section, pushHistory = true) => {
    document.getElementById('admin-dashboard-grid').classList.add('hidden');
    
    if (pushHistory) history.pushState({ screen: 'admin-screen', section: section }, "");

    if (section === 'accounts') {
        document.getElementById('admin-content-section').classList.add('hidden');
        document.getElementById('admin-content-section').classList.remove('block');
        
        document.getElementById('admin-accounts-section').classList.remove('hidden');
        document.getElementById('admin-accounts-section').classList.add('flex');
        window.loadAdminPage('init');
    } else {
        document.getElementById('admin-accounts-section').classList.add('hidden');
        document.getElementById('admin-accounts-section').classList.remove('flex');
        
        document.getElementById('admin-content-section').classList.remove('hidden');
        document.getElementById('admin-content-section').classList.add('block');
        window.adminContentStep = 'parts';
        window.renderProgramUI(window.currentSections, 'admin-program-view', true);
    }
};

window.returnToAdminDashboard = (pushHistory = true) => {
    document.getElementById('admin-accounts-section').classList.add('hidden');
    document.getElementById('admin-accounts-section').classList.remove('flex');
    document.getElementById('admin-content-section').classList.add('hidden');
    document.getElementById('admin-content-section').classList.remove('block');
    document.getElementById('admin-dashboard-grid').classList.remove('hidden');
    window.adminContentStep = 'parts';
    
    if (pushHistory) history.pushState({ screen: 'admin-screen', section: 'dashboard' }, "");
};

window.toggleDarkMode = () => {
    document.documentElement.classList.toggle('dark');
    const isDark = document.documentElement.classList.contains('dark');
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
};

const getBranchImage = (branchId, title) => {
    if(!branchId) return 'https://images.unsplash.com/photo-1419242902214-272b3f66ee7a?q=80&w=1000&auto=format&fit=crop';
    
    if(branchId === 'part_middle') return 'https://images.unsplash.com/photo-1503676260728-1c00da094a0b?q=80&w=1000&auto=format&fit=crop';
    if(branchId === 'part_high') return 'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?q=80&w=1000&auto=format&fit=crop';

    if(branchId === 'm1_b1') return 'https://images.unsplash.com/photo-1493612276216-ee3925520721?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm1_b2') return 'https://images.unsplash.com/photo-1544473244-f6895e69ad8b?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm1_b3') return 'https://images.unsplash.com/photo-1501166222995-bb3b2fa7aca8?q=80&w=1000&auto=format&fit=crop'; 
 
    if(branchId === 'm2_b1') return 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm2_b2') return 'https://images.unsplash.com/photo-1581091226825-a6a2a5aee158?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm2_b3') return 'https://images.unsplash.com/photo-1616423640778-28d1b53229bd?q=80&w=1000&auto=format&fit=crop'; 
   
    if(branchId === 'm3_b1') return 'https://images.unsplash.com/photo-1603126859544-0b73df780b6d?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm3_b2') return 'https://images.unsplash.com/photo-1473649085228-583485e6e4d7?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm3_b3') return 'https://images.unsplash.com/photo-1550751827-4bd374c3f58b?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'm3_b4') return 'https://images.unsplash.com/photo-1516339901601-2e1b62dc0c45?q=80&w=1000&auto=format&fit=crop'; 
   
    if(branchId === 'm4_b1') return 'https://i.ibb.co/hFtLXVVS/Electric-1.webp'; 
    if(branchId === 'm4_b2') return 'https://i.ibb.co/LzDLP4fM/Organic-1.webp'; 
    if(branchId === 'm4_b3') return 'https://i.ibb.co/JFbCRJhY/Physics-1.webp'; 
    if(branchId === 'm4_b4') return 'https://i.ibb.co/60Ykx6mZ/optic-1.webp'; 
    if(branchId === 'm4_b5') return 'https://i.ibb.co/XZKX5XBn/image.webp'; 
  
    if(branchId === 'h1_b1') return 'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'h1_b2') return 'https://images.unsplash.com/photo-1537495329792-41ae41ad3bf0?q=80&w=1000&auto=format&fit=crop'; 
  
    if(branchId === 'h2_b1') return 'https://images.unsplash.com/photo-1528642474498-1af0c17fd8c3?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'h2_b2') return 'https://images.unsplash.com/photo-1518861961448-7098e9fc7eec?q=80&w=1000&auto=format&fit=crop'; 
   
    if(branchId === 'h3_b1') return 'https://images.unsplash.com/photo-1579389083078-4e7018379f7e?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'h3_b2') return 'https://images.unsplash.com/photo-1536697246787-1f7ae568d89a?q=80&w=1000&auto=format&fit=crop'; 
    if(branchId === 'h3_b3') return 'https://images.unsplash.com/photo-1558611848-73f7eb4001a1?q=80&w=1000&auto=format&fit=crop'; 

    if(branchId.endsWith('_s1')) return 'https://i.ibb.co/jvcSCBBc/1.webp'; 
    if(branchId.endsWith('_s2')) return 'https://i.ibb.co/Wv9FJ3h1/2.webp'; 
    if(branchId.endsWith('_s3')) return 'https://i.ibb.co/j9XxTnmK/3.webp'; 
    
    if(title && title.includes('متوسط')) return 'https://images.unsplash.com/photo-1503676260728-1c00da094a0b?q=80&w=1000&auto=format&fit=crop';
    if(title && title.includes('ثانوي')) return 'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?q=80&w=1000&auto=format&fit=crop';
    if(title && title.includes('الفصل')) return 'https://images.unsplash.com/photo-1455734729978-db1ae3368e1f?q=80&w=1000&auto=format&fit=crop';
    
    return 'https://images.unsplash.com/photo-1419242902214-272b3f66ee7a?q=80&w=1000&auto=format&fit=crop';
};

const getBranchIcon = (title) => {
    if(title.includes('شهادتك') || title.includes('شهادات') || title.includes('تجريبية')) return '<i class="ph-fill ph-certificate"></i>';
    if(title.includes('الكهرباء') || title.includes('كهربائية')) return '<i class="ph-fill ph-lightning"></i>';
    if(title.includes('المادة') || title.includes('كيمياء') || title.includes('تحولات')) return '<i class="ph-fill ph-flask"></i>';
    if(title.includes('ميكانيك') || title.includes('حركة')) return '<i class="ph-fill ph-gear-six"></i>';
    if(title.includes('ضوء') || title.includes('بصريات') || title.includes('الضوئية')) return '<i class="ph-fill ph-lightbulb"></i>';
    if(title.includes('طاقة') || title.includes('عمل')) return '<i class="ph-fill ph-battery-full"></i>';
    if(title.includes('مغناطيس') || title.includes('كهرومغناطيسية')) return '<i class="ph-fill ph-magnet"></i>';
    if(title.includes('الفصل')) return '<i class="ph-fill ph-folder-open"></i>';
    return '<i class="ph-fill ph-book-bookmark"></i>'; 
};

window.showToast = (msg, type = 'success') => {
    const toast = document.createElement('div');
    const icon = type === 'error' ? '<i class="ph-fill ph-warning-circle text-2xl"></i>' : '<i class="ph-fill ph-check-circle text-2xl"></i>';
    const bgClass = type === 'error' ? 'bg-red-500/95 dark:bg-red-600/95' : 'bg-slate-800/95 dark:bg-emerald-600/95';
    toast.className = `px-6 py-4 rounded-2xl shadow-2xl text-white font-black text-base text-center transform transition-all duration-300 translate-y-[-20px] opacity-0 border border-white/10 flex items-center justify-center gap-3 backdrop-blur-md z-[120] ${bgClass}`;
    toast.innerHTML = `${icon} <span>${msg}</span>`;
    document.getElementById('toast-container').appendChild(toast);
    setTimeout(() => toast.classList.remove('translate-y-[-20px]', 'opacity-0'), 10);
    setTimeout(() => { 
        toast.classList.add('translate-y-[-20px]', 'opacity-0'); 
        setTimeout(() => toast.remove(), 400);
    }, 4000);
};

window.fireConfetti = () => {
    var duration = 3 * 1000; var end = Date.now() + duration;
    (function frame() {
        confetti({ particleCount: 5, angle: 60, spread: 55, origin: { x: 0 }, colors: ['#22c55e', '#3b82f6', '#f59e0b'] });
        confetti({ particleCount: 5, angle: 120, spread: 55, origin: { x: 1 }, colors: ['#22c55e', '#3b82f6', '#f59e0b'] });
        if (Date.now() < end) requestAnimationFrame(frame);
    }());
};

window.closeRegModal = () => {
    document.getElementById('registration-success-modal').classList.add('hidden');
    document.getElementById('registration-success-modal').classList.remove('flex');
    window.toggleAuthMode(true);
};

const switchScreen = (screenId, pushHistory = true) => {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
    
    if (pushHistory) {
        if (!history.state) history.replaceState({ screen: screenId }, "");
        else if (history.state.screen !== screenId) history.pushState({ screen: screenId }, "");
    }
};

window.startNewJourney = () => {
    if (!window.isRegistering) window.toggleAuthMode(true);
    switchScreen('auth-screen');
};

window.openExistingAccount = () => {
    if (window.isRegistering) window.toggleAuthMode(true);
    switchScreen('auth-screen');
};

window.toggleAuthMode = (pushHistory = true) => {
    window.isRegistering = !window.isRegistering;
    
    if (pushHistory && history.state) {
        history.pushState({ screen: 'auth-screen', isRegistering: window.isRegistering }, "");
    }
    const titleEl = document.getElementById('auth-title');
    if(titleEl) titleEl.innerText = window.isRegistering ? "حساب جديد" : "أكاديمية حمانة";
    
    const btnEl = document.getElementById('auth-action-btn');
    if(btnEl) btnEl.innerHTML = window.isRegistering ? '<i class="ph-bold ph-paper-plane-tilt"></i> إرسال الطلب' : '<i class="ph-bold ph-sign-in"></i> تسجيل الدخول';
    
    const switchEl = document.getElementById('switch-mode-text');
    if(switchEl) switchEl.innerHTML = window.isRegistering ? 'لديك حساب بالفعل؟ سجل دخولك <i class="ph-bold ph-arrow-left"></i>' : '<i class="ph-fill ph-rocket-launch"></i> إنشاء حساب تلميذ جديد';
    
    const authScreen = document.getElementById('auth-screen');
    const loginNameCont = document.getElementById('login-name-container');
    const regNamesCont = document.getElementById('register-names-container');
    const regParentPhoneCont = document.getElementById('register-parent-phone-container');
    const levelSelect = document.getElementById('user-level'); 
    const levelIcon = document.getElementById('level-icon');
    const forgotPassCont = document.getElementById('forgot-password-container');
    
    if(window.isRegistering) {
        if(authScreen) {
            authScreen.classList.remove('max-w-md');
            authScreen.classList.add('max-w-2xl', 'transition-all', 'duration-500'); 
        }
        if(loginNameCont) loginNameCont.classList.add('hidden');
        if(regNamesCont) { regNamesCont.classList.remove('hidden'); regNamesCont.classList.add('flex'); }
        if(regParentPhoneCont) { regParentPhoneCont.classList.remove('hidden'); regParentPhoneCont.classList.add('flex'); }
        if(levelSelect) levelSelect.classList.remove('hidden'); 
        if(levelIcon) levelIcon.classList.remove('hidden');
        if(forgotPassCont) forgotPassCont.classList.add('hidden');
    } else {
        if(authScreen) {
            authScreen.classList.remove('max-w-2xl');
            authScreen.classList.add('max-w-md');
        }
        if(loginNameCont) loginNameCont.classList.remove('hidden');
        if(regNamesCont) { regNamesCont.classList.add('hidden'); regNamesCont.classList.remove('flex'); }
        if(regParentPhoneCont) { regParentPhoneCont.classList.add('hidden'); regParentPhoneCont.classList.remove('flex'); }
        if(levelSelect) levelSelect.classList.add('hidden'); 
        if(levelIcon) levelIcon.classList.add('hidden');
        if(forgotPassCont) forgotPassCont.classList.remove('hidden');
    }
};

window.togglePasswordVisibility = () => {
    const passInput = document.getElementById('password');
    const toggleIcon = document.getElementById('password-toggle-icon');
    
    if (passInput && toggleIcon) {
        if (passInput.type === 'password') {
            passInput.type = 'text';
            toggleIcon.classList.remove('ph-eye-slash');
            toggleIcon.classList.add('ph-eye', 'text-blue-500');
        } else {
            passInput.type = 'password';
            toggleIcon.classList.remove('ph-eye', 'text-blue-500');
            toggleIcon.classList.add('ph-eye-slash');
        }
    }
};

window.cancel2FA = async () => {
    window.tempAdminCode = null;
    window.tempAdminData = null;
    window.tempAdminUsername = null;
    document.getElementById('two-fa-modal').classList.add('hidden');
    document.getElementById('two-fa-modal').classList.remove('flex');
    document.getElementById('two-fa-input').value = '';
    await signOut(auth); 
    switchScreen('auth-screen');
    document.getElementById('auth-screen').classList.remove('blur-sm', 'pointer-events-none');
};

window.verifyAdminCode = async () => {
    const inputCode = document.getElementById('two-fa-input').value.trim();
    const btn = document.getElementById('verify-2fa-btn');
    
    if(!inputCode || inputCode.length < 6) return showToast("يرجى إدخال الكود المكون من 6 أرقام", "error");
    
    const originalHTML = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<i class="ph-bold ph-spinner animate-spin"></i> جاري التحقق...';

    try {
        const url = `${window.GAS_WEB_APP_URL}?action=verify2FA&code=${encodeURIComponent(inputCode)}`;
        const response = await fetch(url);
        const result = await response.json();

        if (result.success) {
            const complexPassword = result.complexPassword;
            const pseudoEmail = `${window.tempAdminUsername}@almojtahid.com`;
            
            await signInWithEmailAndPassword(auth, pseudoEmail, complexPassword);
            const userSnap = await getDoc(doc(usersCol, window.tempAdminUsername));
            
            window.currentUserRecord = { username: window.tempAdminUsername, ...userSnap.data() };
            
            window.tempAdminUsername = null;
            document.getElementById('two-fa-input').value = '';
            document.getElementById('two-fa-modal').classList.add('hidden');
            document.getElementById('two-fa-modal').classList.remove('flex');
            document.getElementById('auth-screen').classList.remove('blur-sm', 'pointer-events-none');

            showToast("تم التحقق بنجاح! أهلاً بك أستاذ.", "success");
            switchScreen('admin-screen');
            startAdminListeners();
        } else {
            btn.classList.add('bg-red-600', 'animate-shake');
            setTimeout(() => btn.classList.remove('bg-red-600', 'animate-shake'), 500);
            showToast(result.error || "الكود غير صحيح، يرجى المحاولة مرة أخرى", "error");
        }
    } catch (e) {
      console.error("Verify 2FA Error:", e);
        showToast(`حدث خطأ في الاتصال بالخادم (${e.code || e.message})`, "error");
    }
    
    btn.disabled = false; btn.innerHTML = originalHTML;
};

window.requestPasswordReset = async () => {
    const usernameInput = document.getElementById('login-username').value.trim();
    if (!usernameInput) return showToast("يرجى كتابة الاسم واللقب أولاً في حقل الدخول لطلب استرجاع كلمة المرور", "error");

    const username = usernameInput.replace(/\s+/g, '_').toLowerCase(); 
    if (username === 'admin') return showToast("عذراً، لا يمكن إرسال طلب لحساب الإدارة", "error");

    if(!await confirmAction(`هل أنت متأكد أنك تريد إرسال طلب استرجاع كلمة مرور لحساب "${usernameInput}" للأستاذ؟`)) return;

    try {
        const userRef = doc(usersCol, username);
        await updateDoc(userRef, { passwordResetRequest: true });
        showToast("تم إرسال الطلب للأستاذ بنجاح! سيتم مراجعة طلبك وإخبارك.", "success");
    } catch (error) {
        console.error("Error:", error);
        if (error.code === 'not-found' || error.code === 'permission-denied') {
            showToast("أنت غير مسجل . قم بالتسجيل في المنصة أولا", "error");
        } else {
            showToast("حدث خطأ في الاتصال بالإنترنت، حاول مرة أخرى.", "error");
        }
    }
};

const RESET_MESSAGES = {
    bad_auth: 'تعذر التحقق من حسابك. أعد تسجيل الدخول',
    wrong_project: 'خادم الموقع مربوط بمشروع Firebase آخر',
    not_allowed: 'لا يمكن تغيير كلمة هذا الحساب',
    not_found: 'لا يوجد حساب دخول لهذا التلميذ. احذفه من القائمة ليسجّل من جديد',
    not_configured: 'مفاتيح Firebase غير مضبوطة في Vercel',
    no_permission: 'مفتاح الخادم لا يملك صلاحية تعديل الحسابات',
    http_404: 'ملف الخادم api/reset-password.js غير مرفوع'
};

window.resolvePasswordReset = async (username) => {
    const displayName = username.replace(/_/g, ' ');
    if (!await confirmAction(`🔑 تعيين كلمة مرور جديدة للتلميذ (${displayName})؟\n\nستتوقف كلمته القديمة عن العمل.`)) return;

    let newPassword;
    try {
        const token = await auth.currentUser.getIdToken();
        const response = await fetch('/api/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ username })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
            return showToast(RESET_MESSAGES[result.error || `http_${response.status}`] || 'تعذر تغيير كلمة المرور، حاول مرة أخرى', 'error');
        }
        newPassword = result.password;
    } catch (error) {
        console.error('Reset password:', error);
        return showToast('حدث خطأ في الاتصال بالإنترنت، حاول مرة أخرى.', 'error');
    }

    const userRef = doc(usersCol, username);
    const phone = (await getDoc(userRef).catch(() => null))?.data()?.phoneNumber;
    const send = await confirmAction(`✅ كلمة المرور الجديدة للتلميذ (${displayName}):\n\n[ ${newPassword} ]\n\nسجّلها الآن فلن تظهر مرة أخرى.\n${phone ? 'اضغط "تأكيد" لإرسالها للولي عبر الواتساب.' : 'لا يوجد رقم هاتف مسجل لهذا التلميذ.'}`);
    if (send && phone) {
        const message = encodeURIComponent(`السلام عليكم.\nهذه بيانات الدخول الجديدة الخاصة بالتلميذ(ة) ${displayName} في أكاديمية حمانة للعلوم الفيزيائية:\n\nالاسم واللقب: ${displayName}\nكلمة المرور: ${newPassword}\n\nبالتوفيق!`);
        window.open(`https://wa.me/213${phone.substring(1)}?text=${message}`, '_blank');
    }

    try {
        await updateDoc(userRef, { passwordResetRequest: false });
        const userIndex = window.adminUsersList.findIndex(u => u.id === username);
        if (userIndex !== -1) window.adminUsersList[userIndex].data.passwordResetRequest = false;
        if (typeof renderAdminTable === 'function') renderAdminTable();
    } catch (error) {
        console.error('Reset flag:', error);
    }
};

window.handleAuth = async () => {
    if (!isAuthReady) return showToast("يتم الاتصال بالسحابة... يرجى الانتظار", "error");
    
    let rawName = "";
    if (window.isRegistering) {
        const fNameEl = document.getElementById('reg-firstname');
        const lNameEl = document.getElementById('reg-lastname');
        if(!fNameEl || !lNameEl) return showToast("حدث خطأ في الواجهة", "error");
        
        const fName = fNameEl.value.trim();
        const lName = lNameEl.value.trim();
        if (fName && lName) {
            rawName = `${fName} ${lName}`.toLowerCase();
        } else {
            return showToast("يرجى كتابة الاسم واللقب", "error");
        }
    } else {
        const loginUserEl = document.getElementById('login-username');
        if(loginUserEl) {
            rawName = loginUserEl.value.trim().toLowerCase();
        } else {
            return showToast("حدث خطأ في الواجهة", "error");
        }
    }

    const password = document.getElementById('password')?.value.trim() || "";
    const level = document.getElementById('user-level')?.value || "";
    const parentName = document.getElementById('parent-name')?.value.trim() || "";
    const phoneNumber = document.getElementById('phone-number')?.value.trim() || "";

    if (!rawName || !password) return showToast("يرجى ملء جميع البيانات المطلوبة", "error");
    if (password.length < 6) return showToast('عذراً، كلمة المرور يجب أن تتكون من 6 "أرقام أو أحرف أو مزيج بينهما" على الأقل', "error");

    if (window.isRegistering) {
        if (!level || !parentName || !phoneNumber) return showToast("يرجى تعبئة جميع الحقول بدقة", "error");
        const phoneRegex = /^(05|06|07)\d{8}$/;
        if(!phoneRegex.test(phoneNumber)) return showToast("رقم الهاتف غير صحيح", "error");
    }

    const btn = document.getElementById('auth-action-btn');
    const originalHTML = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<i class="ph-bold ph-spinner animate-spin text-2xl"></i> جاري التحقق...';

    const username = rawName.replace(/\s+/g, '_');
    const pseudoEmail = `${username}@almojtahid.com`;
    const userRef = doc(usersCol, username); 

    try {
        if (window.isRegistering) {
            await createUserWithEmailAndPassword(auth, pseudoEmail, password);
            await setDoc(userRef, { 
                role: 'student', 
                approved: false, 
                clickedLinks: [],
                level: level, 
                parentName: parentName, 
                phoneNumber: phoneNumber,
                streak: 0,
                xp: 0, 
                lastLoginDate: ''
            });
            document.getElementById('registration-success-modal').classList.remove('hidden');
            document.getElementById('registration-success-modal').classList.add('flex');
            if(document.getElementById('reg-firstname')) document.getElementById('reg-firstname').value = ''; 
            if(document.getElementById('reg-lastname')) document.getElementById('reg-lastname').value = ''; 
            if(document.getElementById('password')) document.getElementById('password').value = '';
            await signOut(auth); 
        } else {
            if (username === 'admin') {
                try {
                    const url = `${window.GAS_WEB_APP_URL}?action=request2FA&username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}`;
                    const response = await fetch(url);
                    const result = await response.json();
                    
                    if (result.success) {
                        window.tempAdminUsername = username;
                        document.getElementById('two-fa-modal').classList.remove('hidden');
                        document.getElementById('two-fa-modal').classList.add('flex');
                        document.getElementById('auth-screen').classList.add('blur-sm', 'pointer-events-none');
                    } else {
                        showToast(result.error || "بيانات الدخول غير صحيحة", "error");
                    }
                } catch (e) {
                    showToast("حدث خطأ في الاتصال بالخادم الآمن", "error");
                }
            } else {
                await signInWithEmailAndPassword(auth, pseudoEmail, password);
                const userSnap = await getDoc(userRef);
                
                if (!userSnap.exists()) {
                    showToast("حدث خطأ: الحساب موجود لكن البيانات مفقودة.", "error");
                    await signOut(auth);
                    btn.disabled = false; btn.innerHTML = originalHTML;
                    return;
                }

                let data = userSnap.data();
                window.currentUserRecord = { username, ...data };
                
                // كلمات المرور لا تُحفظ في قاعدة البيانات: نحذف ما حُفظ سابقاً
                if ('password' in data) {
                    delete window.currentUserRecord.password;
                    await updateDoc(userRef, { password: deleteField() }).catch(e => console.error('Password cleanup:', e));
                }
                
                if (!window.currentUserRecord.approved) {
                    switchScreen('pending-screen');
                    await signOut(auth);
                } else {
                    await checkAndUpdateStreak(userRef, window.currentUserRecord);
                  await syncStudentLeaderboard(username, window.currentUserRecord);

                    document.getElementById('display-username').innerText = username.replace(/_/g, ' ');
                    document.getElementById('student-level-display').innerText = levelNames[window.currentUserRecord.level] || "مستوى غير محدد";
                    
                    switchScreen('app-screen');
                    startStudentListeners();
                    if (typeof window.initPomodoro === 'function') {
                        window.initPomodoro();
                    }
                    if(document.getElementById('login-username')) document.getElementById('login-username').value = '';
                    if(document.getElementById('password')) document.getElementById('password').value = '';
                }
            }
        }
    } catch (err) { 
        console.error("Auth Error:", err);
        if (window.isRegistering && auth.currentUser) {
            try { await auth.currentUser.delete(); } catch(e) {}
        }
        if (err.code === 'auth/invalid-email') {
            showToast("صيغة الاسم غير مقبولة", "error");
        } else if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
            showToast("بيانات الدخول غير صحيحة", "error");
        } else if (err.code === 'auth/email-already-in-use') {
            showToast("هذا الاسم علق في النظام بسبب محاولة سابقة. يرجى إضافة اسم الأب لجعله مميزاً (مثال: محمد علي أحمد).", "error");
        } else if (err.code === 'auth/network-request-failed') {
            showToast("ضعف في الاتصال بالإنترنت، يرجى المحاولة مرة أخرى.", "error");
        } else {
            showToast(`حدث خطأ في الاتصال، يرجى المحاولة لاحقاً. (${err.code || err.message})`, "error");
        }
    }
    btn.disabled = false; btn.innerHTML = originalHTML;
};

const defaultProgramData = [
    { 
        id: "part_middle", 
        title: "التعليم المتوسط", 
        color: "blue", 
        years: [
            { 
                id: "m_y1", 
                title: "السنة الأولى متوسط", 
                branches: [
                    { id: "m1_b1", title: "الظواهر الكهربائية", categories: { lessons: [], exercises: [] } },
                    { id: "m1_b2", title: "المادة وتحولاتها", categories: { lessons: [], exercises: [] } },
                    { id: "m1_b3", title: "الظواهر الضوئية", categories: { lessons: [], exercises: [] } },
                    { id: "m1_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "m1_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "m1_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            },
            { 
                id: "m_y2", 
                title: "السنة الثانية متوسط", 
                branches: [
                    { id: "m2_b1", title: "المادة وتحولاتها", categories: { lessons: [], exercises: [] } },
                    { id: "m2_b2", title: "الظواهر الميكانيكية", categories: { lessons: [], exercises: [] } },
                    { id: "m2_b3", title: "الظواهر الكهرومغناطيسية", categories: { lessons: [], exercises: [] } },
                    { id: "m2_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "m2_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "m2_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            },
            { 
                id: "m_y3", 
                title: "السنة الثالثة متوسط", 
                branches: [
                    { id: "m3_b1", title: "المادة وتحولاتها", categories: { lessons: [], exercises: [] } },
                    { id: "m3_b2", title: "الطاقة", categories: { lessons: [], exercises: [] } },
                    { id: "m3_b3", title: "الظواهر الكهربائية", categories: { lessons: [], exercises: [] } },
                    { id: "m3_b4", title: "الظواهر الضوئية", categories: { lessons: [], exercises: [] } },
                    { id: "m3_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "m3_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "m3_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            },
            { 
                id: "m_y4", 
                title: "السنة الرابعة متوسط", 
                branches: [
                    { id: "m4_b1", title: "الظواهر الكهربائية", categories: { lessons: [], exercises: [] } },
                    { id: "m4_b2", title: "المادة وتحولاتها", categories: { lessons: [], exercises: [] } },
                    { id: "m4_b3", title: "الظواهر الميكانيكية", categories: { lessons: [], exercises: [] } },
                    { id: "m4_b4", title: "الظواهر الضوئية", categories: { lessons: [], exercises: [] } },
                    { id: "m4_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "m4_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "m4_s3", title: "الفصل 3", categories: { terms: [], exams: [] } },
                    { id: "m4_b5", title: "شهادتك 🎓", categories: { past_exams: [], mock_exams: [] } }
                ] 
            }
        ] 
    },
    { 
        id: "part_high", 
        title: "التعليم الثانوي", 
        color: "indigo", 
        years: [
            { 
                id: "h_y1", 
                title: "السنة أولى ثانوي", 
                branches: [
                    { id: "h1_b1", title: "بنية وهندسة أفراد بعض الأنواع الكيميائية", categories: { lessons: [], exercises: [] } },
                    { id: "h1_b2", title: "القوة والحركات المستقيمة", categories: { lessons: [], exercises: [] } },
                    { id: "h1_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "h1_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "h1_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            },
            { 
                id: "h_y2", 
                title: "السنة الثانية ثانوي", 
                branches: [
                    { id: "h2_b1", title: "المقاربة الكيفية لطاقة جملة وانحفاظها", categories: { lessons: [], exercises: [] } },
                    { id: "h2_b2", title: "العمل والطاقة الحركية", categories: { lessons: [], exercises: [] } },
                    { id: "h2_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "h2_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "h2_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            },
            { 
                id: "h_y3", 
                title: "السنة الثالثة ثانوي", 
                branches: [
                    { id: "h3_b1", title: "تطور جملة كيميائية نحو حالة التوازن", categories: { lessons: [], exercises: [] } },
                    { id: "h3_b2", title: "التحولات النووية", categories: { lessons: [], exercises: [] } },
                    { id: "h3_b3", title: "الظواهر الكهربائية", categories: { lessons: [], exercises: [] } },
                    { id: "h3_s1", title: "الفصل 1", categories: { terms: [], exams: [] } },
                    { id: "h3_s2", title: "الفصل 2", categories: { terms: [], exams: [] } },
                    { id: "h3_s3", title: "الفصل 3", categories: { terms: [], exams: [] } }
                ] 
            }
        ] 
    }
];

onAuthStateChanged(auth, async (user) => {
    isAuthReady = true;
    if (user) {
        try {
            if (user.email === 'admin@almojtahid.com') {
                const adminDoc = await getDoc(doc(usersCol, 'admin'));
                if (!adminDoc.exists()) await setDoc(doc(usersCol, 'admin'), { role: 'admin', approved: true, clickedLinks: [] });
                
                const oldMainDoc = await getDoc(doc(programCol, 'main'));
                if (oldMainDoc.exists()) {
                    let data = oldMainDoc.data();
                    if(data.sections && data.sections.length >= 2) {
                        await setDoc(doc(programCol, 'part_middle'), data.sections[0]);
                        await setDoc(doc(programCol, 'part_high'), data.sections[1]);
                    }
                    await setDoc(doc(programCol, 'meta'), {
                        liveStreamUrl: data.liveStreamUrl || "",
                        latestUpdates: data.latestUpdates || []
                    });
                    await deleteDoc(doc(programCol, 'main')); 
                } else {
                    const metaDoc = await getDoc(doc(programCol, 'meta'));
                    if (!metaDoc.exists()) {
                        if (typeof defaultProgramData !== 'undefined') {
                            await setDoc(doc(programCol, 'part_middle'), defaultProgramData[0]);
                            await setDoc(doc(programCol, 'part_high'), defaultProgramData[1]);
                        }
                        await setDoc(doc(programCol, 'meta'), { liveStreamUrl: "", latestUpdates: [] });
                    }
                }
            }

            if (user.email && !window.currentUserRecord && !window.isRegistering) {
                const username = user.email.split('@')[0];
                const userRef = doc(usersCol, username);
                const userSnap = await getDoc(userRef);
                
                if (userSnap.exists()) {
                    let data = userSnap.data();
                    
                    if (data.role === 'admin') {
                        window.currentUserRecord = { username: 'admin', ...data };
                        document.getElementById('two-fa-modal').classList.add('hidden');
                        document.getElementById('two-fa-modal').classList.remove('flex');
                        document.getElementById('auth-screen').classList.remove('blur-sm', 'pointer-events-none');
                        
                        switchScreen('admin-screen'); 
                        startAdminListeners();
                        return; 
                    } 
                    
                    window.currentUserRecord = { username, ...data };
                    if (!window.currentUserRecord.approved) {
                        switchScreen('pending-screen');
                        await signOut(auth);
                    } else {
                        await checkAndUpdateStreak(userRef, window.currentUserRecord);
                      await syncStudentLeaderboard(username, window.currentUserRecord);

                        document.getElementById('display-username').innerText = username.replace(/_/g, ' ');
                        document.getElementById('student-level-display').innerText = levelNames[window.currentUserRecord.level] || "مستوى غير محدد";
                        
                        switchScreen('app-screen'); 
                        startStudentListeners();
                        if (typeof window.initPomodoro === 'function') {
                            window.initPomodoro();
                        }
                        
                        // 🚀 نظام التوجيه الذكي (التقاط النقر من الإشعار)
                        const urlParams = new URLSearchParams(window.location.search);
                        if (urlParams.get('action') === 'chat') {
                            setTimeout(() => {
                                window.openChat('admin');
                                // تنظيف الرابط بعد فتح الدردشة
                                window.history.replaceState({}, document.title, window.location.pathname);
                            }, 1000);
                        }
                    }
                } else {
                    switchScreen('landing-screen');
                    await signOut(auth);
                }
            }
        } catch(e) { 
            console.error("OnAuthState Error:", e); 
            switchScreen('landing-screen');
        }
    } else {
        const currentHash = window.location.hash.substring(1);
        if (currentHash === 'auth-screen') {
            switchScreen('auth-screen');
        } else {
            switchScreen('landing-screen'); 
        }
        document.getElementById('auth-screen').classList.remove('blur-sm', 'pointer-events-none');
    }
});

window.loginAsStudent = (studentUsername) => {
    const studentObj = window.adminUsersList.find(u => u.id === studentUsername);
    if(!studentObj) return;

    window.originalAdminRecord = { ...window.currentUserRecord };
    window.currentUserRecord = { username: studentObj.id, ...studentObj.data };
    window.studentViewMode = 'grid'; 
    
    document.getElementById('display-username').innerText = window.currentUserRecord.username.replace(/_/g, ' ');
    document.getElementById('student-level-display').innerText = levelNames[window.currentUserRecord.level] || "مستوى غير محدد";
    
    const streakEl = document.getElementById('student-streak-count');
    if(streakEl) streakEl.innerText = window.currentUserRecord.streak || 0;
    
    document.getElementById('return-admin-btn').classList.remove('hidden');
    document.getElementById('student-settings-btn').classList.add('hidden'); 
    document.getElementById('student-chat-btn').classList.add('hidden'); 
    document.getElementById('student-dark-btn').classList.add('hidden'); 
    document.getElementById('student-logout-btn').classList.add('hidden'); 
    document.getElementById('student-notif-btn').classList.add('hidden');

    if(unsubscribeChatMeta) unsubscribeChatMeta();

    switchScreen('app-screen');
    startStudentListeners();
    window.initPomodoro();
    showToast(`أنت الآن داخل حساب التلميذ في وضع المراقبة`);
};

window.returnToAdmin = () => {
    if(!window.originalAdminRecord) return;
    window.currentUserRecord = { ...window.originalAdminRecord };
    window.originalAdminRecord = null;
    
    document.getElementById('return-admin-btn').classList.add('hidden');
    document.getElementById('student-settings-btn').classList.remove('hidden');
    document.getElementById('student-chat-btn').classList.remove('hidden');
    document.getElementById('student-dark-btn').classList.remove('hidden');
    document.getElementById('student-logout-btn').classList.remove('hidden');
    document.getElementById('student-notif-btn').classList.remove('hidden');

    if(unsubscribeStudentData) unsubscribeStudentData();
    if(unsubscribeChatMeta) unsubscribeChatMeta();
    if(pomodoroInterval) clearInterval(pomodoroInterval);

    switchScreen('admin-screen');
    openAdminSection('accounts');
    startAdminListeners();
    showToast("تمت العودة لمتابعة التلاميذ بنجاح");
};

// ==========================================
// 🚪 دالة تسجيل الخروج المحسنة مع نافذة التأكيد
// ==========================================
window.logout = async () => {
    // 1. أولاً: نعرض نافذة التأكيد قبل أن نغلق أي شيء!
    const isConfirmed = await confirmAction("هل أنت متأكد أنك تريد تسجيل الخروج من حسابك؟");

    // 2. إذا ضغط المستخدم على "تأكيد"
    if (isConfirmed) {
        showToast("جاري تسجيل الخروج...", "success");

        // الآن فقط نغلق النوافذ المفتوحة
        try { if(typeof window.closeSettings === 'function') window.closeSettings(true); } catch(e) {}
        try { if(typeof window.closeChat === 'function') window.closeChat(true); } catch(e) {}
        try { window.closeLiveRoom?.(true); } catch(e) {}

        // تنظيف التخزين المحلي
        try { sessionStorage.clear(); } catch(e) {}
        
        // إيقاف مستمعي قاعدة البيانات
        try {
            if(typeof unsubscribeProgram === 'function' && unsubscribeProgram) unsubscribeProgram();
            if(typeof unsubscribeUsers === 'function' && unsubscribeUsers) unsubscribeUsers();
            if(typeof unsubscribeStudentData === 'function' && unsubscribeStudentData) unsubscribeStudentData();
            if(typeof unsubscribeChat === 'function' && unsubscribeChat) unsubscribeChat();
            if(typeof unsubscribeChatMeta === 'function' && unsubscribeChatMeta) unsubscribeChatMeta();
            if(typeof window.unsubscribeResetRequests === 'function' && window.unsubscribeResetRequests) window.unsubscribeResetRequests();
            if(typeof window.unsubscribePendingUsers === 'function' && window.unsubscribePendingUsers) window.unsubscribePendingUsers();
            if(typeof pomodoroInterval !== 'undefined' && pomodoroInterval) clearInterval(pomodoroInterval);
        } catch(e) {}
        
        // الخروج الفعلي من فايربيز
        try {
            await signOut(auth);
        } catch(e) { console.error("Firebase logout error:", e); }
        
        window.currentUserRecord = null; 
        window.originalAdminRecord = null;
        
        // إعادة تهيئة الواجهة
        try {
            const passEl = document.getElementById('password');
            if (passEl) passEl.value = '';
            
            const hideElements = ['return-admin-btn'];
            const showElements = ['student-settings-btn', 'student-chat-btn', 'student-dark-btn', 'student-logout-btn', 'student-notif-btn'];
            
            hideElements.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.classList.add('hidden');
            });
            
            showElements.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.classList.remove('hidden');
            });

            const authScreen = document.getElementById('auth-screen');
            if (authScreen) authScreen.classList.remove('blur-sm', 'pointer-events-none');
        } catch(e) {}

        // توجيه المستخدم لصفحة تسجيل الدخول
        try { switchScreen('auth-screen'); } catch(e) {}
    }
};

window.openSettings = () => {
    document.getElementById('settings-username').value = window.currentUserRecord.username.replace(/_/g, ' ');
    const phoneContainer = document.getElementById('settings-phone-container');
    const phoneInput = document.getElementById('settings-new-phone');
    
    if(window.currentUserRecord.role === 'admin') {
        phoneContainer.style.display = 'none';
    } else {
        phoneContainer.style.display = 'block';
        phoneInput.value = window.currentUserRecord.phoneNumber || '';
    }

    // 💡 التحديث الجديد: جعل الزر تبادلياً (تفعيل / إلغاء)
    const notifBtn = document.getElementById('enable-notif-btn');
    if (notifBtn) {
        if (window.currentUserRecord.fcmToken) {
            // حالة الإلغاء (زر أحمر)
            notifBtn.innerHTML = '<i class="ph-bold ph-bell-slash text-2xl"></i> إيقاف الإشعارات';
            notifBtn.className = "w-full bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 font-black py-4 rounded-xl transition border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/50 shadow-sm text-xl flex items-center justify-center gap-2 mt-4 cursor-pointer";
            notifBtn.disabled = false; 
        } else {
            // حالة التفعيل (زر برتقالي)
            notifBtn.innerHTML = '<i class="ph-bold ph-bell-ringing text-2xl"></i> تفعيل الإشعارات';
            notifBtn.className = "w-full bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 font-black py-4 rounded-xl transition border border-amber-200 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/50 shadow-sm text-xl flex items-center justify-center gap-2 mt-4 cursor-pointer";
            notifBtn.disabled = false;
        }
    }

    const modal = document.getElementById('settings-modal'); 
    const content = document.getElementById('settings-content');
    if(modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
    setTimeout(() => { if(content) { content.classList.remove('scale-95'); content.classList.add('scale-100'); } }, 10);
};

window.closeSettings = (isFromPopState = false) => {
    const modal = document.getElementById('settings-modal'); 
    const content = document.getElementById('settings-content');
    
    if (content) {
        content.classList.remove('scale-100'); 
        content.classList.add('scale-95');
    }
    if (modal) {
        setTimeout(() => { modal.classList.add('hidden'); modal.classList.remove('flex'); }, 300);
    }
    
    if (!isFromPopState && history.state && history.state.modalOpen === 'settings-modal') history.back();
};

window.saveSettingsData = async () => {
    const phoneInput = document.getElementById('settings-new-phone');
    let updates = {};

    if(window.currentUserRecord.role !== 'admin') {
        const newPhone = phoneInput.value.trim();
        const phoneRegex = /^(05|06|07)\d{8}$/;
        
        if(newPhone && !phoneRegex.test(newPhone)) return showToast("رقم الهاتف غير صحيح! يجب أن يبدأ بـ 05، 06، أو 07", "error");
        if(newPhone && newPhone !== window.currentUserRecord.phoneNumber) updates.phoneNumber = newPhone;
    }

    if (Object.keys(updates).length === 0) {
        closeSettings();
        return showToast("لم تقم بإجراء أي تغييرات", "success");
    }

    try {
        await updateDoc(doc(usersCol, window.currentUserRecord.username), updates);
        if(updates.phoneNumber) window.currentUserRecord.phoneNumber = updates.phoneNumber;
        
        showToast("تم تحديث رقم الهاتف بنجاح 💾");
        closeSettings();
    } catch(e) { 
        showToast("حدث خطأ أثناء الحفظ", "error"); 
    }
};

window.openBroadcastModal = () => {
    document.getElementById('broadcast-modal').classList.remove('hidden');
    document.getElementById('broadcast-modal').classList.add('flex');
    document.getElementById('broadcast-message').value = '';
};

window.closeBroadcastModal = () => {
    document.getElementById('broadcast-modal').classList.add('hidden');
    document.getElementById('broadcast-modal').classList.remove('flex');
};

window.executeBroadcast = async () => {
    const target = document.getElementById('broadcast-target').value;
    const message = document.getElementById('broadcast-message').value.trim();

    if (!message) return showToast("يرجى كتابة نص الإعلان أولاً!", "error");

    let targetName = document.querySelector(`#broadcast-target option[value="${target}"]`).innerText;
    if (!await confirmAction(`هل أنت متأكد من إرسال هذا الإعلان إلى: ${targetName}؟`)) return;

    const btn = document.getElementById('send-broadcast-btn');
    const origHTML = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="ph-bold ph-spinner animate-spin text-xl"></i> جاري الإرسال...';

    try {
        let targetQuery = query(usersCol, where('role', '==', 'student'), where('approved', '==', true));
        if (target !== 'all') {
            targetQuery = query(usersCol, where('role', '==', 'student'), where('approved', '==', true), where('level', '==', target));
        }
        const snap = await getDocs(targetQuery);
        
        if (snap.empty) {
            showToast("لا يوجد تلاميذ مفعلين في هذا المستوى حالياً", "error");
            btn.disabled = false; btn.innerHTML = origHTML;
            return;
        }
        
        const batch = writeBatch(db);
        const timestamp = Date.now();
        let count = 0;
        let fcmTokens = []; // 🔔 مصفوفة لجمع مفاتيح الهواتف

        snap.forEach(user => {
            const username = user.id;
            const data = user.data();
            const msgId = timestamp.toString() + '_' + count;
            const msgRef = doc(collection(db, chatsPath, username, 'messages'), msgId);
            const chatDocRef = doc(db, chatsPath, username);

            // حفظ الإعلان في المنصة
            batch.set(msgRef, {
                sender: 'admin',
                text: `📢 إعلان إداري:\n\n${message}`, 
                timestamp: timestamp + count, 
                isSystemMessage: true 
            });

            batch.set(chatDocRef, { unreadStudent: increment(1) }, { merge: true });
            
            // 🔔 جمع المفاتيح للإشعارات المباشرة
            if (data.fcmToken) {
                fcmTokens.push(data.fcmToken);
            }
            count++;
        });

        await batch.commit();

        // 🔔 إرسال الإشعار الفعلي للهواتف!
        if (fcmTokens.length > 0) {
            try {
                await sendPush({
                        title: 'أكاديمية حمانة 📢',
                        body: message,
                        tokens: fcmTokens,
                        // 💡 هذا السطر يخبر الإشعار بفتح التطبيق مع أمر فتح الدردشة
                        url: `${APP_ORIGIN}/?action=chat`
                    });
            } catch (notifError) {
                console.error('Notification Error:', notifError);
                showToast('لم يُرسل إشعار الهواتف', 'error');
            }
        }

        showToast(`تم إرسال الإعلان إلى ${count} تلميذ بنجاح 🚀`, "success");
        window.closeBroadcastModal();

    } catch (e) {
        console.error("Broadcast Error", e);
        showToast("حدث خطأ أثناء إرسال الإعلان. تحقق من الإنترنت", "error");
    }

    btn.disabled = false; btn.innerHTML = origHTML;
};

window.filterMainStudents = (mainType) => {
    window.adminMainFilter = mainType;
    window.adminSubFilter = 'all'; 
    
    ['all', 'middle', 'high'].forEach(t => {
        let btn = document.getElementById(`filter-main-${t}`);
        if(btn) {
            if(t === mainType) { btn.classList.add('bg-white', 'dark:bg-slate-700', 'text-blue-600', 'dark:text-white', 'shadow-sm'); btn.classList.remove('text-slate-500', 'dark:text-slate-400'); } 
            else { btn.classList.remove('bg-white', 'dark:bg-slate-700', 'text-blue-600', 'dark:text-white', 'shadow-sm'); btn.classList.add('text-slate-500', 'dark:text-slate-400'); }
        }
    });

    const subContainer = document.getElementById('sub-filter-container');
    if (mainType === 'all') {
        subContainer.classList.add('hidden'); subContainer.classList.remove('flex');
    } else {
        subContainer.classList.remove('hidden'); subContainer.classList.add('flex');
        let html = `<button onclick="filterSubStudents('all')" id="filter-sub-all" class="px-4 py-1.5 rounded-lg font-black text-xs bg-indigo-600 text-white shadow-sm transition-all flex items-center gap-1"><i class="ph-fill ph-circles-four"></i> كل السنوات</button>`;
        
        if (mainType === 'middle') {
            const years = [{id: 'm_y1', t: 'الأولى متوسط'}, {id: 'm_y2', t: 'الثانية متوسط'}, {id: 'm_y3', t: 'الثالثة متوسط'}, {id: 'm_y4', t: 'الرابعة متوسط'}];
            years.forEach(y => { html += `<button onclick="filterSubStudents('${y.id}')" id="filter-sub-${y.id}" class="px-4 py-1.5 rounded-lg font-black text-xs bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all flex items-center gap-1"><i class="ph-fill ph-door"></i> ${y.t}</button>`; });
        } else if (mainType === 'high') {
            const years = [{id: 'h_y1', t: 'أولى ثانوي'}, {id: 'h_y2', t: 'الثانية ثانوي'}, {id: 'h_y3', t: 'الثالثة ثانوي'}];
            years.forEach(y => { html += `<button onclick="filterSubStudents('${y.id}')" id="filter-sub-${y.id}" class="px-4 py-1.5 rounded-lg font-black text-xs bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all flex items-center gap-1"><i class="ph-fill ph-door"></i> ${y.t}</button>`; });
        }
        subContainer.innerHTML = html;
    }
    renderAdminTable(); 
};

window.filterSubStudents = (subType) => {
    window.adminSubFilter = subType;
    const subContainer = document.getElementById('sub-filter-container');
    if(subContainer) {
        Array.from(subContainer.children).forEach(btn => {
            if (btn.id === `filter-sub-${subType}`) {
                btn.className = "px-4 py-1.5 rounded-lg font-black text-xs bg-indigo-600 text-white shadow-sm transition-all flex items-center gap-1";
            } else {
                btn.className = "px-4 py-1.5 rounded-lg font-black text-xs bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all flex items-center gap-1";
            }
        });
    }
    renderAdminTable(); 
};

window.toggleSelectAll = () => { const state = document.getElementById('select-all-cb').checked; document.querySelectorAll('.student-cb').forEach(cb => cb.checked = state); };

window.toggleUserStatus = async (uid, isApproved, phone) => {
    if (isApproved) {
        if(await confirmAction("هل أنت متأكد من إلغاء تفعيل هذا الحساب؟")) {
            await updateDoc(doc(usersCol, uid), { approved: false });
            await syncStudentLeaderboard(uid, { role: 'student', approved: false });
            showToast("تم إلغاء التفعيل");
            window.loadAdminPage('init'); 
        }
    } else {
        let waLink = null;
        if (phone) {
            let waMessage = encodeURIComponent("السلام عليكم. معكم أكاديمية حمانة للعلوم الفيزيائية نعلمكم أنه تم قبول إبنكم على مستوى المنصة نتمنى له النجاح والتوفيق. لأي إستفسار راسلونا عبر المنصة");
            waLink = `https://wa.me/213${phone.substring(1)}?text=${waMessage}`;
        }
        let win = null; if(waLink) win = window.open(waLink, '_blank'); 
        
        try {
            await updateDoc(doc(usersCol, uid), { approved: true });
            const studentObj = window.adminUsersList.find(u => u.id === uid);
            const studentData = studentObj ? studentObj.data : (await getDoc(doc(usersCol, uid))).data();
            if (studentData) {
                await syncStudentLeaderboard(uid, { ...studentData, approved: true });
            }
            showToast("تم تفعيل الحساب بنجاح ✅");
            window.loadAdminPage('init'); 
        } catch(e) {
            if(win) win.close(); showToast("حدث خطأ أثناء التفعيل", "error");
        }
    }
};

// حسابات الدخول لا يحذفها إلا الخادم (api/accounts.js)
const ACCOUNT_MESSAGES = {
    bad_auth: 'تعذر التحقق من حسابك. أعد تسجيل الدخول',
    wrong_project: 'خادم الموقع مربوط بمشروع Firebase آخر',
    not_allowed: 'هذا الإجراء للأستاذ فقط',
    not_configured: 'مفاتيح Firebase غير مضبوطة في Vercel',
    no_permission: 'مفتاح الخادم لا يملك صلاحية حذف الحسابات',
    http_404: 'ملف الخادم api/accounts.js غير مرفوع'
};

const accountsApi = async (body) => {
    const response = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
        body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
        const code = result.error || `http_${response.status}`;
        throw Object.assign(new Error(code), { code });
    }
    return result;
};

const deleteLoginAccounts = async (usernames) => {
    for (let i = 0; i < usernames.length; i += 100) {
        await accountsApi({ action: 'delete', usernames: usernames.slice(i, i + 100) });
    }
};

const accountError = (error) => {
    console.error('Accounts:', error);
    showToast(ACCOUNT_MESSAGES[error.code] || 'تعذر حذف حساب الدخول، حاول مرة أخرى', 'error');
};

// أسماء علقت من حذف سابق: حساب دخول دون ملف تلميذ
window.releaseStuckNames = async () => {
    try {
        const { names } = await accountsApi({ action: 'stuck' });
        if (!names.length) return showToast('لا توجد أسماء عالقة 👍', 'success');
        const list = names.slice(0, 8).map(n => `• ${n.replace(/_/g, ' ')}`).join('\n') + (names.length > 8 ? `\n… و${names.length - 8} غيرها` : '');
        if (!await confirmAction(`حسابات دخول بلا ملف تلميذ (${names.length}):\n\n${list}\n\nحذفها يسمح بالتسجيل بهذه الأسماء من جديد.`)) return;
        await deleteLoginAccounts(names);
        showToast(`تم تحرير الأسماء العالقة (${names.length}) ✅`, 'success');
    } catch (error) {
        accountError(error);
    }
};

window.bulkAction = async (action) => {
    const checked = Array.from(document.querySelectorAll('.student-cb:checked')).map(cb => cb.value);
    if(checked.length === 0) return showToast("يرجى تحديد تلميذ واحد على الأقل", "error");
    
    const actionText = action === 'approve' ? 'تفعيل' : (action === 'deactivate' ? 'إلغاء تفعيل' : 'حذف نهائي لـ');
    if(!await confirmAction(`هل أنت متأكد من ${actionText} ${checked.length} حساب(ات)؟`)) return;

    showToast("جاري تنفيذ الإجراء، يرجى الانتظار...", "success");

    // حساب الدخول أولاً: إن فشل لا نحذف الملف حتى لا يعلق الاسم
    if (action === 'delete') {
        try { await deleteLoginAccounts(checked); } catch (error) { return accountError(error); }
    }

    try {
        const batch = writeBatch(db);
        for (let username of checked) {
            const userRef = doc(usersCol, username);
            const lbRef = doc(leaderboardCol, username);

            if (action === 'approve') {
                batch.update(userRef, { approved: true });
                const studentObj = window.adminUsersList.find(u => u.id === username);
                if (studentObj && studentObj.data) {
                    batch.set(lbRef, {
                        displayName: username.replace(/_/g, ' '),
                        level: studentObj.data.level || '',
                        xp: typeof studentObj.data.xp === 'number' ? studentObj.data.xp : 0,
                        approved: true
                    });
                }
            } else if (action === 'deactivate') {
                batch.update(userRef, { approved: false });
                batch.delete(lbRef);
            } else if (action === 'delete') {
                batch.delete(userRef);
                batch.delete(lbRef);
            }
        }
        await batch.commit();
        showToast(`تم ${actionText} الحسابات المحددة بنجاح 🚀`);
        document.getElementById('select-all-cb').checked = false;
        window.loadAdminPage('init');
    } catch (e) {
        console.error("Bulk Action Error:", e);
        showToast("حدث خطأ أثناء تنفيذ الإجراء", "error");
    }
};

window.loadLeaderboard = async () => {
     if(!window.currentUserRecord || window.currentUserRecord.role === 'admin') return;
     
     try {
         const q = query(
             leaderboardCol,
             where('level', '==', window.currentUserRecord.level),
             where('approved', '==', true),
             orderBy('xp', 'desc'),
             limit(10)
         );
         const snap = await getDocs(q);
         window.allStudentsProgress = [];
         snap.forEach(d => {
              const data = d.data();
              window.allStudentsProgress.push({
                  id: d.id,
                  displayName: data.displayName || d.id.replace(/_/g, ' '),
                  level: data.level,
                  xp: typeof data.xp === 'number' ? data.xp : 0
              });
         });
         renderLeaderboard();
     } catch(e) { 
         console.error("Error loading leaderboard", e); 
     }
};

const renderLeaderboard = () => {
    if(!window.currentUserRecord || window.currentUserRecord.role === 'admin') return;
    const container = document.getElementById('leaderboard-container');
    container.innerHTML = '';
    
    let levelMates = window.allStudentsProgress.sort((a, b) => b.xp - a.xp);
    
    if(levelMates.length === 0) { container.innerHTML = `<div class="flex flex-col items-center justify-center p-6 opacity-50"><i class="ph-fill ph-ghost text-5xl mb-2"></i><div class="text-slate-500 dark:text-slate-400 font-bold text-center">لا يوجد منافسون بعد.. كن أنت المتصدر!</div></div>`; return; }

    let html = '<div class="flex flex-col gap-2">';
    levelMates.forEach((student, index) => {
        let rank = index + 1; let rankClass = ''; let medal = '';
        if(rank === 1) { 
            rankClass = 'rank-1 shadow-sm border border-amber-200 dark:border-amber-800'; 
            medal = `<span class="text-amber-600 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/50 rounded-full w-8 h-8 flex items-center justify-center text-sm font-black shadow-inner">1</span>`; 
        }
        else if(rank === 2) { 
            rankClass = 'rank-2 shadow-sm border border-slate-200 dark:border-slate-600'; 
            medal = `<span class="text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 rounded-full w-8 h-8 flex items-center justify-center text-sm font-black shadow-inner">2</span>`; 
        }
        else if(rank === 3) { 
            rankClass = 'rank-3 shadow-sm border border-orange-200 dark:border-orange-800'; 
            medal = `<span class="text-orange-600 dark:text-orange-400 bg-orange-100 dark:bg-orange-900/50 rounded-full w-8 h-8 flex items-center justify-center text-sm font-black shadow-inner">3</span>`; 
        }
        else { 
            rankClass = 'bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700'; 
            medal = `<span class="text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 rounded-full w-7 h-7 flex items-center justify-center text-xs font-black">${rank}</span>`; 
        }
        let isMe = student.id === window.currentUserRecord.username;
        let safeDisplayName = escapeHtml(student.displayName || student.id.replace(/_/g, ' '));
        html += `
            <div class="leaderboard-row flex items-center justify-between p-3 rounded-2xl ${rankClass} ${isMe ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : ''}">
                <div class="flex items-center gap-3">
                    <div class="text-2xl w-6 flex justify-center">${medal}</div>
                    <div class="text-slate-700 dark:text-slate-200 font-bold text-sm ${isMe ? 'text-blue-700 dark:text-blue-400 font-black' : ''}">${isMe ? 'أنت (بطل المنصة)' : safeDisplayName}</div>
                </div>
                <div class="bg-gradient-to-r from-emerald-400 to-teal-500 text-white px-3 py-1 rounded-lg text-xs font-black shadow-inner flex items-center gap-1">${student.xp} XP</div>
            </div>`;
    });
    html += '</div>'; container.innerHTML = html;
};

const renderAdminTable = () => {
    const tbody = document.getElementById('students-table-body');
    tbody.innerHTML = ''; 
    let levelStats = {}; 
    
    const searchInput = document.getElementById('admin-student-search');
    const searchQuery = searchInput ? searchInput.value.trim().toLowerCase() : '';
    let displayCount = 0;

    window.adminUsersList.forEach(d => {
        const data = d.data;
        if(data.level) levelStats[data.level] = (levelStats[data.level] || 0) + 1;

        let isMiddle = data.level && data.level.startsWith('m_');
        let isHigh = data.level && data.level.startsWith('h_');
        
        if(window.adminMainFilter === 'middle' && !isMiddle) return;
        if(window.adminMainFilter === 'high' && !isHigh) return;
        if(window.adminSubFilter !== 'all' && data.level !== window.adminSubFilter) return;

        if (searchQuery) {
            const studentName = d.id.toLowerCase();
            const parentName = (data.parentName || '').toLowerCase();
            if (!studentName.includes(searchQuery) && !parentName.includes(searchQuery)) {
                return; 
            }
        }

        displayCount++; 

        let levelDisplay = data.level ? (levelNames[data.level] || data.level) : "غير محدد";
        let prog = calculateProgressXP(data.level, data, window.currentSections);
        let displayName = d.id.replace(/_/g, ' ');
        let safeId = d.id.replace(/'/g, "\\'");
        
        let waProgMsg = encodeURIComponent(`السلام عليكم ولي أمر التلميذ(ة) ${displayName}. نعلمكم من أكاديمية حمانة للعلوم الفيزيائية أن نسبة إنجاز ابنكم في الدروس هي ${prog.percent}% بمجموع نقاط ${prog.xp} XP. لأي استفسار يرجى مراسلتنا.`);
        let waProgLink = data.phoneNumber ? `https://wa.me/213${data.phoneNumber.substring(1)}?text=${waProgMsg}` : '#';

        let parentInfo = data.parentName ? 
            `<div class="flex items-center flex-wrap gap-2">
                <span class="font-black text-slate-800 dark:text-slate-200">${escapeHtml(data.parentName)}</span>
                ${data.phoneNumber ? `<a href="${waProgLink}" target="_blank" class="text-[#25D366] hover:text-[#128C7E] transition hover:scale-110" title="إعلام بالتقدم عبر الواتساب"><i class="ph-fill ph-whatsapp-logo text-2xl drop-shadow-sm"></i></a>` : ''}
                ${data.passwordResetRequest ? `<button onclick="resolvePasswordReset('${safeId}')" class="bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 px-2 py-1 rounded-lg text-xs font-black animate-pulse border border-red-200 dark:border-red-800 flex items-center gap-1 hover:bg-red-100 transition-colors" title="التلميذ نسي كلمة المرور"><i class="ph-bold ph-key"></i> طلب كلمة جديدة</button>` : ''}
            </div>` 
            : '<div class="text-sm text-slate-400 dark:text-slate-500 font-bold">غير متوفر</div>';

        let unreadCount = window.adminChatsData[d.id]?.unreadAdmin || 0;
        let chatBadge = unreadCount > 0 ? `<span class="absolute -top-2 -right-2 bg-red-500 text-white text-[10px] font-black w-5 h-5 flex items-center justify-center rounded-full animate-bounce shadow-md border border-white">${unreadCount}</span>` : '';

        let statusBtn = data.approved 
            ? `<button onclick="toggleUserStatus('${safeId}', true, '${data.phoneNumber||''}')" aria-label="تغيير الحالة" class="px-4 py-1.5 rounded-full text-xs font-black shadow-sm bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 hover:scale-105 transition" title="انقر لإلغاء التفعيل">مفعل ✅</button>`
            : `<button onclick="toggleUserStatus('${safeId}', false, '${data.phoneNumber||''}')" aria-label="تغيير الحالة" class="px-4 py-1.5 rounded-full text-xs font-black shadow-sm bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border border-amber-200 dark:border-amber-800 hover:scale-105 transition" title="اضغط للتفعيل ومراسلة الولي">انتظار ⏳</button>`;

        const badgeInfo = getStudentBadge(prog.xp);
        const streakCount = data.streak || 0;

        tbody.innerHTML += `
            <tr class="hover:bg-blue-50/40 dark:hover:bg-blue-900/20 transition duration-200 group">
                <td class="p-4 text-center border-b border-slate-100 dark:border-slate-700"><input type="checkbox" aria-label="تحديد التلميذ" class="student-cb custom-cb" value="${d.id}"></td>
                <td class="p-4 border-b border-slate-100 dark:border-slate-700">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center text-blue-600 dark:text-blue-400 text-2xl flex-shrink-0 shadow-inner border border-blue-200/50 dark:border-blue-800/50"><i class="ph-fill ph-user"></i></div>
                        <div>
                            <div class="font-black text-slate-800 dark:text-white text-lg group-hover:text-blue-600 transition">${displayName}</div>
                            <button onclick="resolvePasswordReset('${safeId}')" class="text-xs text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded border border-blue-200/50 dark:border-blue-800/50 font-bold mt-1 inline-flex items-center gap-1.5 hover:bg-blue-100 transition"><i class="ph-fill ph-key opacity-70"></i> كلمة مرور جديدة</button>
                        </div>
                    </div>
                    <div class="mt-3 bg-slate-50 dark:bg-slate-900/50 p-2.5 rounded-lg border border-slate-100 dark:border-slate-700">${parentInfo}</div>
                </td>
                <td class="p-4 text-sm font-black text-slate-600 dark:text-slate-300 text-center border-b border-slate-100 dark:border-slate-700">${levelDisplay}</td>
                <td class="p-4 text-center border-b border-slate-100 dark:border-slate-700">
                    <div class="flex items-center justify-center gap-2 mb-1">
                        <div class="inline-flex bg-gradient-to-r from-emerald-400 to-teal-500 text-white px-2 py-1 rounded text-xs font-black shadow-sm">${prog.xp} XP</div>
                        <div class="inline-flex bg-orange-100 text-orange-600 dark:bg-orange-900/50 dark:text-orange-400 px-2 py-1 rounded text-xs font-black shadow-sm border border-orange-200 dark:border-orange-800"><i class="ph-fill ph-fire ml-1"></i>${streakCount}</div>
                    </div>
                    <div class="text-[10px] font-bold text-slate-400 dark:text-slate-500 mt-1 flex justify-center items-center gap-1"><span class="${badgeInfo.cls.replace('border', '')} px-1.5 py-0.5 rounded-sm">${badgeInfo.icon} ${badgeInfo.name}</span> إنجاز: ${prog.percent}%</div>
                </td>
                <td class="p-4 text-center border-b border-slate-100 dark:border-slate-700">${statusBtn}</td>
                <td class="p-4 text-left border-b border-slate-100 dark:border-slate-700">
                    <div class="flex gap-2 justify-end">
                        <button onclick="loginAsStudent('${safeId}')" aria-label="مراقبة حساب التلميذ" class="bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 px-3 py-1.5 rounded-lg text-xs font-black hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition border border-indigo-200 dark:border-indigo-800 shadow-sm flex items-center gap-1" title="مراقبة حساب التلميذ"><i class="ph-bold ph-sign-in"></i> دخول للحساب</button>
                        <button onclick="openChat('${safeId}')" aria-label="مراسلة التلميذ" class="relative icon-btn w-9 h-9 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 text-lg shadow-sm border border-blue-200 dark:border-blue-800" title="مراسلة"><i class="ph-bold ph-chat-circle-dots"></i>${chatBadge}</button>
                        <button onclick="upgradeStudentLevel('${safeId}', '${data.level}')" class="text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-700 p-2 rounded-lg transition" title="ترقية للعام القادم وتفريغ البيانات"><i class="ph-bold ph-trend-up text-lg"></i></button>
                        <button onclick="deleteStudentBtn('${safeId}')" class="text-red-500 hover:bg-red-50 dark:hover:bg-slate-700 p-2 rounded-lg transition" title="حذف الحساب نهائياً"><i class="ph-bold ph-trash text-lg"></i></button>
                    </div>
                </td>
            </tr>`;
    });

    if (displayCount === 0) {
         tbody.innerHTML = '<tr><td colspan="6" class="text-center p-8 opacity-60"><i class="ph-fill ph-ghost text-4xl text-slate-400 mb-2"></i><br>لا يوجد تلاميذ في هذه الصفحة</td></tr>';
    }
};

window.loadAdminPage = async (direction = 'init') => {
    const tbody = document.getElementById('students-table-body');
    tbody.innerHTML = '<tr><td colspan="6" class="text-center p-10"><i class="ph-bold ph-spinner animate-spin text-3xl text-blue-500"></i> جاري التحميل...</td></tr>';
    
    const pageSize = 50; 
    let queryConstraints = [where('role', '==', 'student')];

    const searchQuery = document.getElementById('admin-student-search').value.trim();
    if (searchQuery) {
        queryConstraints.push(
            where(documentId(), '>=', searchQuery.toLowerCase()), 
            where(documentId(), '<=', searchQuery.toLowerCase() + '\uf8ff'),
            orderBy(documentId())
        );
        direction = 'init'; 
    } else {
        queryConstraints.push(orderBy(documentId())); 
    }

    if (direction === 'next' && window.adminLastVisible) {
        window.adminPageCursors.push(window.adminFirstVisible);
        queryConstraints.push(startAfter(window.adminLastVisible));
        window.adminCurrentPage++;
    } else if (direction === 'prev' && window.adminPageCursors.length > 0) {
        let prevStart = window.adminPageCursors.pop();
        queryConstraints.push(startAt(prevStart));
        window.adminCurrentPage--;
    } else if (direction === 'init') {
        window.adminCurrentPage = 1;
        window.adminPageCursors = [];
    }
    queryConstraints.push(limit(pageSize));

    try {
        const q = query(usersCol, ...queryConstraints);
        const snap = await getDocs(q);

        if (snap.empty) {
            if (direction === 'next') showToast('لا يوجد المزيد من التلاميذ في الصفحة التالية');
            if (direction === 'init') tbody.innerHTML = '<tr><td colspan="6" class="text-center p-8 opacity-60">لا يوجد بيانات مطابقة</td></tr>';
            else renderAdminTable(); 
            return;
        }

        window.adminFirstVisible = snap.docs[0];
        window.adminLastVisible = snap.docs[snap.docs.length - 1];

        window.adminUsersList = [];
        snap.forEach(d => { window.adminUsersList.push({ id: d.id, data: d.data() }); });
        
        renderAdminTable();
        document.getElementById('page-indicator').innerText = `الصفحة ${window.adminCurrentPage}`;

    } catch (e) {
        console.error("Pagination Error:", e);
        showToast("حدث خطأ في تحميل البيانات", "error");
    }
};

// حذف كلمات المرور التي حفظتها النسخ السابقة (عند دخول الأستاذ)
let purgingPasswords = false;
const purgeStoredPasswords = async () => {
    if (purgingPasswords) return;
    purgingPasswords = true;
    let removed = 0;
    for (const col of [usersCol, collection(db, 'users')]) {
        try {
            const stored = (await getDocs(col)).docs.filter(d => 'password' in d.data());
            for (let i = 0; i < stored.length; i += 400) {
                const batch = writeBatch(db);
                stored.slice(i, i + 400).forEach(d => batch.update(d.ref, { password: deleteField() }));
                await batch.commit();
            }
            removed += stored.length;
        } catch (error) {
            console.error('Password purge:', error);
        }
    }
    if (removed) showToast(`حُذفت كلمات المرور المحفوظة (${removed}) 🔒`, 'success');
    purgingPasswords = false;
};

const startAdminListeners = () => {
    window.loadAdminStats();
    purgeStoredPasswords();

    unsubscribeProgram = onSnapshot(programCol, (snapshot) => {
        let mid = null, hi = null, meta = null;
        snapshot.forEach(d => {
            if(d.id === 'part_middle') mid = d.data();
            if(d.id === 'part_high') hi = d.data();
            if(d.id === 'meta') meta = d.data();
        });
        
        if(mid && hi && meta) {
            window.currentSections = [mid, hi];
            window.currentUpdates = meta.latestUpdates || [];
            if (meta.liveStreamUrl !== undefined) {
                window.currentLiveUrl = meta.liveStreamUrl;
                window.updateLiveStreamUI(meta.liveStreamUrl, meta.liveStreamTarget);
            }
            if (!document.getElementById('admin-content-section').classList.contains('hidden')) {
                window.renderProgramUI(window.currentSections, 'admin-program-view', true);
            }
        }
    });

    window.adminAlerts = { chats: {}, resets: {}, pending: {} };

    window.renderAdminAlerts = () => {
        let totalUnread = 0;
        let notifHtml = '';

        for (let username of Object.keys(window.adminAlerts.resets)) {
            totalUnread++;
            let studentName = username.replace(/_/g, ' ');
            let safeUsername = username.replace(/'/g, "\\'");
            notifHtml += `
                <button onclick="document.getElementById('admin-student-search').value='${safeUsername}'; openAdminSection('accounts'); window.loadAdminPage('init');" class="flex items-center justify-between p-3 bg-red-50 dark:bg-red-900/20 rounded-xl hover:bg-red-100 dark:hover:bg-red-900/40 transition border border-red-100 dark:border-red-800/50 group text-right w-full mb-2 shadow-sm">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-full bg-red-200 dark:bg-red-800 text-red-700 dark:text-red-300 flex items-center justify-center text-xl shadow-inner animate-pulse"><i class="ph-fill ph-key"></i></div>
                        <div>
                            <div class="font-black text-slate-800 dark:text-white text-sm group-hover:text-red-600 transition">${studentName}</div>
                            <div class="text-xs text-red-500 dark:text-red-400 font-bold mt-0.5">طلب استرجاع كلمة المرور!</div>
                        </div>
                    </div>
                    <i class="ph-bold ph-arrow-left text-red-500 text-xl group-hover:-translate-x-1 transition"></i>
                </button>
            `;
        }

        for (let username of Object.keys(window.adminAlerts.pending)) {
            totalUnread++;
            let studentName = username.replace(/_/g, ' ');
            let safeUsername = username.replace(/'/g, "\\'");
            notifHtml += `
                <button onclick="document.getElementById('admin-student-search').value='${safeUsername}'; openAdminSection('accounts'); window.loadAdminPage('init');" class="flex items-center justify-between p-3 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition border border-emerald-100 dark:border-emerald-800/50 group text-right w-full mb-2 shadow-sm">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-full bg-emerald-200 dark:bg-emerald-800 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xl shadow-inner animate-pulse"><i class="ph-fill ph-user-plus"></i></div>
                        <div>
                            <div class="font-black text-slate-800 dark:text-white text-sm group-hover:text-emerald-600 transition">${studentName}</div>
                            <div class="text-xs text-emerald-500 dark:text-emerald-400 font-bold mt-0.5">تلميذ جديد ينتظر التفعيل!</div>
                        </div>
                    </div>
                    <i class="ph-bold ph-arrow-left text-emerald-500 text-xl group-hover:-translate-x-1 transition"></i>
                </button>
            `;
        }

        for (let [username, data] of Object.entries(window.adminAlerts.chats)) {
            totalUnread += data.unreadAdmin;
            let studentName = username.replace(/_/g, ' ');
            let safeUsername = username.replace(/'/g, "\\'");
            notifHtml += `
                <button onclick="openChat('${safeUsername}')" class="flex items-center justify-between p-3 bg-amber-50 dark:bg-amber-900/20 rounded-xl hover:bg-amber-100 dark:hover:bg-amber-900/40 transition border border-amber-100 dark:border-amber-800/50 group text-right w-full mb-2 shadow-sm">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-full bg-amber-200 dark:bg-amber-800 text-amber-700 dark:text-amber-300 flex items-center justify-center text-xl shadow-inner"><i class="ph-fill ph-user"></i></div>
                        <div>
                            <div class="font-black text-slate-800 dark:text-white text-sm group-hover:text-amber-600 transition">${studentName}</div>
                            <div class="text-xs text-slate-500 dark:text-slate-400 font-bold mt-0.5">لديك ${data.unreadAdmin} رسالة/إشعار</div>
                        </div>
                    </div>
                    <i class="ph-bold ph-chat-circle-dots text-amber-500 text-xl group-hover:scale-110 transition"></i>
                </button>
            `;
        }

        const globalBadge = document.getElementById('admin-global-badge');
        const notifContainer = document.getElementById('admin-notifications-container');
        
        if (globalBadge) {
            if (totalUnread > 0) {
                globalBadge.innerText = totalUnread > 99 ? '99+' : totalUnread;
                globalBadge.classList.remove('hidden');
                if(notifContainer) notifContainer.innerHTML = notifHtml;
            } else {
                globalBadge.classList.add('hidden');
                if(notifContainer) notifContainer.innerHTML = '<div class="text-center text-slate-500 dark:text-slate-400 text-sm font-bold p-4 opacity-70"><i class="ph-fill ph-bell-slash text-4xl mb-2"></i><br>لا توجد إشعارات جديدة</div>';
            }
        }
    };

    if(unsubscribeChatMeta) unsubscribeChatMeta();
    const unreadQuery = query(collection(db, chatsPath), where('unreadAdmin', '>', 0));
    unsubscribeChatMeta = onSnapshot(unreadQuery, (snapshot) => {
        window.adminAlerts.chats = {}; 
        window.adminChatsData = {}; 
        snapshot.forEach(d => { 
            let data = d.data();
            window.adminChatsData[d.id] = data; 
            if(data.unreadAdmin > 0) {
                window.adminAlerts.chats[d.id] = data;
            }
        }); 
        renderAdminTable(); 
        if (typeof window.renderAdminAlerts === 'function') window.renderAdminAlerts();
    });

    const resetQuery = query(usersCol, where('passwordResetRequest', '==', true));
    if (window.unsubscribeResetRequests) window.unsubscribeResetRequests();
    window.unsubscribeResetRequests = onSnapshot(resetQuery, (snapshot) => {
        window.adminAlerts.resets = {}; 
        snapshot.forEach((doc) => {
            window.adminAlerts.resets[doc.id] = doc.data();
            const userIndex = window.adminUsersList.findIndex(u => u.id === doc.id);
            if(userIndex !== -1) {
                window.adminUsersList[userIndex].data.passwordResetRequest = true;
            }
        });
        if (typeof renderAdminTable === 'function') renderAdminTable();
        if (typeof window.renderAdminAlerts === 'function') window.renderAdminAlerts();
    });

    const pendingQuery = query(usersCol, where('approved', '==', false), where('role', '==', 'student'));
    if (window.unsubscribePendingUsers) window.unsubscribePendingUsers();
    window.unsubscribePendingUsers = onSnapshot(pendingQuery, (snapshot) => {
        window.adminAlerts.pending = {};
        snapshot.forEach(doc => {
            window.adminAlerts.pending[doc.id] = doc.data();
        });
        if (typeof window.renderAdminAlerts === 'function') window.renderAdminAlerts();
    });
};

window.loadAdminStats = async () => {
    const container = document.getElementById('header-stats-container');
    if(!container) return;
    container.innerHTML = '<div class="col-span-2 text-center text-sm font-bold text-slate-500 py-4"><i class="ph-bold ph-spinner animate-spin text-2xl mb-2"></i><br>جاري جلب الإحصائيات...</div>';
    
    try {
        const levels = ["m_y1", "m_y2", "m_y3", "m_y4", "h_y1", "h_y2", "h_y3"];
        let total = 0;
        const colors = ['bg-blue-50 text-blue-700 border-blue-200', 'bg-emerald-50 text-emerald-700 border-emerald-200', 'bg-amber-50 text-amber-700 border-amber-200', 'bg-purple-50 text-purple-700 border-purple-200'];
        
        let fetchPromises = levels.map(async (lvl, i) => {
            const q = query(usersCol, where('role', '==', 'student'), where('level', '==', lvl));
            const snapshot = await getCountFromServer(q);
            const count = snapshot.data().count;
            if(count > 0) {
                total += count;
                let c = colors[i % colors.length];
                return `<div class="p-3 rounded-xl border flex justify-between items-center text-center shadow-sm ${c} dark:bg-slate-700/50 dark:border-slate-600 dark:text-white"><span class="text-xs font-black">${levelNames[lvl]}</span><span class="text-lg font-black">${count}</span></div>`;
            }
            return '';
        });

        const results = await Promise.all(fetchPromises);
        document.getElementById('hover-total-students').innerText = total;
        container.innerHTML = results.join('') || '<div class="col-span-2 text-center text-sm font-bold text-slate-500">لا يوجد تلاميذ حالياً</div>';
    } catch(e) {
        console.error("Stats Error:", e);
        container.innerHTML = '<div class="col-span-2 text-center text-red-500 text-sm font-bold">خطأ في جلب البيانات</div>';
    }
};

const startStudentListeners = () => {
    let isInitialProgramLoad = true;
    let targetPart = window.currentUserRecord.level.startsWith('m_') ? 'part_middle' : 'part_high';
    const progQuery = query(programCol, where(documentId(), 'in', ['meta', targetPart]));

    unsubscribeProgram = onSnapshot(progQuery, (snapshot) => {
        let loadedSections = []; 
        let meta = null;

        snapshot.forEach(d => {
            if(d.id === 'meta') meta = d.data();
            else loadedSections.push(d.data());
        });

        if(loadedSections.length > 0 && meta) {
            window.currentSections = loadedSections;
            window.currentUpdates = meta.latestUpdates || [];

            let shouldShowLive = false;
            if (meta.liveStreamUrl && meta.liveStreamUrl.trim() !== "") {
                let target = meta.liveStreamTarget || 'all';
                if (target === 'all' || target === window.currentUserRecord.level) {
                    shouldShowLive = true;
                }
            }

            if (shouldShowLive) {
                window.currentLiveUrl = meta.liveStreamUrl;
                window.updateLiveStreamUI(meta.liveStreamUrl);
            } else {
                window.currentLiveUrl = "";
                window.updateLiveStreamUI("");
            }

            if(document.getElementById('lesson-search').value.trim() === '') { 
                window.renderProgramUI(window.currentSections, 'student-program-view', false); 
            }
            updateProgressUI(window.currentSections); 

            if (window.currentUserRecord && window.currentUserRecord.role === 'student') {
                let myUpdates = window.currentUpdates.filter(u => u.level === window.currentUserRecord.level);
                let seenUpdates = JSON.parse(localStorage.getItem(`seen_updates_${window.currentUserRecord.username}`)) || [];

                if (!isInitialProgramLoad) {
                    myUpdates.forEach(u => {
                        if (!seenUpdates.includes(u.id) && (Date.now() - u.timestamp < 15000)) {
                            showToast(`محتوى جديد متاح: ${u.title}`, 'success');
                        }
                    });
                }
                
                renderStudentNotifications(myUpdates, seenUpdates);
            }
            
            isInitialProgramLoad = false;
        }
    });
    
    if(unsubscribeStudentData) unsubscribeStudentData();
    unsubscribeStudentData = onSnapshot(doc(usersCol, window.currentUserRecord.username), (docSnap) => {
        if(docSnap.exists()) {
            let data = docSnap.data();
            window.currentUserRecord.clickedLinks = data.clickedLinks || [];
            window.currentUserRecord.phoneNumber = data.phoneNumber || ''; 
            
            if(data.streak !== undefined) window.currentUserRecord.streak = data.streak;
            if(data.lastLoginDate !== undefined) window.currentUserRecord.lastLoginDate = data.lastLoginDate;
            
            updateProgressUI(window.currentSections || []); 
            
            if(document.getElementById('lesson-search').value.trim() === '') { window.renderProgramUI(window.currentSections || [], 'student-program-view', false); } 
            else { window.executeStudentSearch(); }
        }
    });

    window.loadLeaderboard();

    if(unsubscribeChatMeta) unsubscribeChatMeta();
    unsubscribeChatMeta = onSnapshot(doc(db, chatsPath, window.currentUserRecord.username), (docSnap) => {
        const badge = document.getElementById('student-chat-badge');
        if(docSnap.exists() && docSnap.data().unreadStudent > 0) { badge.innerText = docSnap.data().unreadStudent; badge.classList.remove('hidden'); } 
        else { badge.classList.add('hidden'); }
    });
};

window.openChat = async (targetUser) => {
    window.activeChatUser = targetUser; 
    let displayTarget = window.currentUserRecord.role === 'admin' ? targetUser.replace(/_/g, ' ') : "الأستاذ";
    document.getElementById('chat-target-name').innerText = displayTarget;
    
    history.pushState({ ...history.state, modalOpen: 'chat-modal' }, "");

    const modal = document.getElementById('chat-modal');
    modal.classList.remove('hidden'); modal.classList.add('flex');
    
    let chatRoomId = window.currentUserRecord.role === 'admin' ? targetUser : window.currentUserRecord.username;
    let messagesRef = collection(db, chatsPath, chatRoomId, 'messages');
    
    const chatDocRef = doc(db, chatsPath, chatRoomId);
    await setDoc(chatDocRef, { [window.currentUserRecord.role === 'admin' ? 'unreadAdmin' : 'unreadStudent']: 0 }, { merge: true });

    if(unsubscribeChat) unsubscribeChat();
    
    const q = query(messagesRef, orderBy("timestamp", "asc"), limit(100));
    
    unsubscribeChat = onSnapshot(q, (snapshot) => {
        let msgs = []; snapshot.forEach(d => msgs.push({ id: d.id, ...d.data() }));
        
        let chatHtml = '';
        msgs.forEach(m => {
            let isMine = m.sender === window.currentUserRecord.role; let isAdminMsg = m.sender === 'admin';
            let bubbleClass = isMine ? 'chat-mine dark:bg-blue-900/30 dark:border-blue-800' : 'chat-other dark:bg-slate-800 dark:border-slate-700';
            let alignment = isMine ? 'self-end' : 'self-start';
            let textColor = isAdminMsg && !isMine ? 'text-red-600 dark:text-red-400 font-bold' : 'text-slate-700 dark:text-slate-200';
            
            if (m.isSystemMessage) {
                bubbleClass = 'bg-amber-100 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700 border-2 w-full max-w-[95%] text-center mx-auto shadow-md';
                alignment = 'self-center';
                textColor = 'text-amber-900 dark:text-amber-400 font-black';
            }

            chatHtml += `<div class="chat-bubble ${bubbleClass} ${alignment} shadow-sm transition hover:shadow-md"><p class="text-[14px] whitespace-pre-wrap break-words ${textColor}" dir="auto">${escapeHtml(m.text)}</p></div>`;
        });
        
        const msgBox = document.getElementById('chat-messages');
        if(msgBox) {
            msgBox.innerHTML = chatHtml || `<div class="h-full flex flex-col items-center justify-center opacity-50"><i class="ph-fill ph-hand-waving text-6xl text-slate-400 mb-3"></i><div class="text-center text-slate-500 font-bold bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm text-sm">أهلاً بك! يمكنك المراسلة هنا.</div></div>`;
            msgBox.scrollTop = msgBox.scrollHeight;
        }
        if (window.activeChatUser) setDoc(doc(db, chatsPath, chatRoomId), { [window.currentUserRecord.role === 'admin' ? 'unreadAdmin' : 'unreadStudent']: 0 }, { merge: true });
    }, e => { console.error("Chat Error", e); });
};

window.closeChat = (isFromPopState = false) => { 
    const modal = document.getElementById('chat-modal');
    if (modal) {
        modal.classList.add('hidden'); 
        modal.classList.remove('flex'); 
    }
    if(unsubscribeChat) unsubscribeChat(); 
    window.activeChatUser = null; 
    
    if (!isFromPopState && history.state && history.state.modalOpen === 'chat-modal') history.back();
};

window.sendChatMessage = async () => {
    let inputEl = document.getElementById('chat-input'); let text = inputEl.value.trim();
    if(!text) return; 
    
    let btn = document.getElementById('send-msg-btn'); const origHtml = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<i class="ph-bold ph-spinner animate-spin"></i>';

    try {
        let chatRoomId = window.currentUserRecord.role === 'admin' ? window.activeChatUser : window.currentUserRecord.username;
        let chatDocRef = doc(db, chatsPath, chatRoomId); let messagesRef = collection(db, chatsPath, chatRoomId, 'messages');
        await setDoc(doc(messagesRef, Date.now().toString()), { sender: window.currentUserRecord.role, text: text, timestamp: Date.now() });
        await setDoc(chatDocRef, { [window.currentUserRecord.role === 'admin' ? 'unreadStudent' : 'unreadAdmin']: increment(1) }, { merge: true });
        inputEl.value = ''; setTimeout(() => { const msgBox = document.getElementById('chat-messages'); if(msgBox) msgBox.scrollTop = msgBox.scrollHeight; }, 100);
    } catch(e) { console.error(e); showToast("فشل الإرسال. تأكد من اتصالك بالإنترنت", "error"); }
    btn.disabled = false; btn.innerHTML = origHtml;
};

window.markStudentNotificationsAsRead = () => {};

window.goToUpdate = (branchTitle, updateId, updateTitle) => {
    if (window.currentUserRecord) {
        let hiddenUpdates = JSON.parse(localStorage.getItem(`seen_updates_${window.currentUserRecord.username}`)) || [];
        if (!hiddenUpdates.includes(updateId)) {
            hiddenUpdates.push(updateId);
            localStorage.setItem(`seen_updates_${window.currentUserRecord.username}`, JSON.stringify(hiddenUpdates));
        }
    }

    window.highlightedLessonTitle = updateTitle;

    let targetBranchId = null;
    if (window.currentSections) {
        window.currentSections.forEach(p => p.years.forEach(y => {
            if(y.id === window.currentUserRecord.level) {
                y.branches.forEach(b => {
                    if (b.title === branchTitle) targetBranchId = b.id;
                });
            }
        }));
    }

    if (targetBranchId) {
        window.studentActiveBranchTab = targetBranchId; 
        window.studentViewMode = 'details'; 
        window.renderProgramUI(window.currentSections, 'student-program-view', false);
        
        let metaUpdates = window.currentUpdates || [];
        let myUpdates = metaUpdates.filter(u => u.level === window.currentUserRecord.level);
        let hidden = JSON.parse(localStorage.getItem(`seen_updates_${window.currentUserRecord.username}`)) || [];
        window.renderStudentNotifications(myUpdates, hidden);
        
        setTimeout(() => {
            const targetView = document.getElementById('student-program-view');
            if(targetView) targetView.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 200);
    }
};

window.renderStudentNotifications = (myUpdates, hiddenUpdates) => {
    let notifHtml = '';
    let visibleUpdates = myUpdates.filter(u => !hiddenUpdates.includes(u.id));
    let sortedUpdates = [...visibleUpdates].sort((a, b) => b.timestamp - a.timestamp);

    sortedUpdates.forEach(update => {
        notifHtml += `
            <button id="notif-${update.id}" onclick="goToUpdate('${escapeHtml(update.branch)}', '${update.id}', '${escapeHtml(update.title).replace(/'/g, "\\'")}')" class="w-full text-right flex items-start gap-3 p-3 rounded-xl border bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800 transition shadow-sm hover:shadow-md hover:scale-[1.02] mb-2 last:mb-0">
                <div class="notif-icon w-8 h-8 rounded-full bg-white dark:bg-slate-700 flex items-center justify-center flex-shrink-0 shadow-sm text-blue-600 dark:text-blue-400 animate-pulse">
                    <i class="ph-bold ph-bell-ringing"></i>
                </div>
                <div class="flex-1">
                    <div class="font-black text-sm text-slate-800 dark:text-white leading-tight mb-1">${update.title}</div>
                    <div class="text-[11px] font-bold text-slate-500 dark:text-slate-400">في وحدة: ${update.branch}</div>
                </div>
                <div class="self-center flex-shrink-0 bg-blue-100 dark:bg-blue-900/50 rounded-lg px-2 py-1">
                    <span class="text-[10px] font-black text-blue-600 dark:text-blue-400">تصفح <i class="ph-bold ph-arrow-left"></i></span>
                </div>
            </button>`;
    });

    const badge = document.getElementById('student-global-badge');
    const container = document.getElementById('student-notifications-container');

    if (badge) {
        if (sortedUpdates.length > 0) {
            badge.innerText = sortedUpdates.length > 9 ? '9+' : sortedUpdates.length;
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    }

    if (container) {
        if (sortedUpdates.length > 0) {
            container.innerHTML = notifHtml;
        } else {
            container.innerHTML = '<div class="text-center text-slate-500 dark:text-slate-400 text-sm font-bold p-6 opacity-70"><i class="ph-fill ph-bell-slash text-5xl mb-3"></i><br>لا توجد دروس أو إشعارات جديدة</div>';
        }
    }
};

const calculateProgressXP = (levelId, data, sections) => {
    if(!sections || !levelId) return { xp: 0, percent: 0 };
    let xp = 0; let totalLinks = 0; let clickedLinks = data.clickedLinks || [];
    sections.forEach(p => p.years.forEach(y => {
        if(y.id === levelId) {
            y.branches.forEach(b => {
                let cats = b.id === 'm4_b5' ? ['past_exams', 'mock_exams'] : (b.id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises']);
                cats.forEach(cat => {
                    let links = b.categories[cat] || [];
                    totalLinks += links.length;
                    links.forEach((_, lIdx) => { if(clickedLinks.includes(`${b.id}_${cat}_${lIdx}`)) xp += XP_PER_ITEM; });
                });
            });
        }
    }));
    let percent = totalLinks === 0 ? 0 : Math.round(( (xp / XP_PER_ITEM) / totalLinks) * 100);
    return { xp, percent };
};

const updateProgressUI = (sections) => {
    if(!window.currentUserRecord || window.currentUserRecord.role === 'admin') return;
    let result = calculateProgressXP(window.currentUserRecord.level, window.currentUserRecord, sections);
    const bar = document.getElementById('progress-bar-fill'); const txt = document.getElementById('progress-text-xp');
    if(bar) bar.style.width = `${result.percent}%`; 
    if(txt) txt.innerText = `${result.xp}`;

    const badgeInfo = getStudentBadge(result.xp);
    const rankBadgeEl = document.getElementById('student-rank-badge');
    const iconBadgeEl = document.getElementById('student-badge-icon');
    
    if (rankBadgeEl) {
        rankBadgeEl.innerHTML = `${badgeInfo.icon} ${badgeInfo.name}`;
        rankBadgeEl.className = `text-sm font-black px-3 py-1 rounded-lg border shadow-sm transition-colors flex items-center gap-1 ${badgeInfo.cls}`;
    }
    if (iconBadgeEl) {
        iconBadgeEl.innerHTML = badgeInfo.icon;
        iconBadgeEl.className = `w-14 h-14 rounded-2xl shadow-lg flex items-center justify-center text-3xl transition-colors ${badgeInfo.cls}`;
    }
    
    const streakEl = document.getElementById('student-streak-count');
    if (streakEl) streakEl.innerText = window.currentUserRecord.streak || 0;
};

window.trackLinkClick = async (branchId, cat, lIdx, url) => {
    window.openEmbedModal(url);
    
    window.highlightedLessonTitle = null;
    let btnEl = document.getElementById(`lesson-btn-${branchId}-${cat}-${lIdx}`);
    if (btnEl) {
        btnEl.classList.remove('ring-4', 'ring-yellow-400', 'bg-yellow-50', 'dark:bg-yellow-900/30', 'shadow-lg', 'animate-pulse', 'z-10', 'scale-[1.02]', 'border-yellow-300');
    }
    
    if (window.currentUserRecord && window.currentUserRecord.role !== 'admin') {
        if (window.originalAdminRecord) {
            showToast("أنت في وضع المراقبة، لن يتم تسجيل هذا الدرس كمقروء ولن تحسب النقاط للتلميذ.", "error");
            return;
        }

        let clickedLinks = [...(window.currentUserRecord.clickedLinks || [])];
        let linkId = `${branchId}_${cat}_${lIdx}`;
        if (!clickedLinks.includes(linkId)) {
            clickedLinks.push(linkId);
            window.currentUserRecord.clickedLinks = clickedLinks;
            window.fireConfetti();
            
            let result = calculateProgressXP(window.currentUserRecord.level, window.currentUserRecord, window.currentSections);
            showToast(`+${XP_PER_ITEM} XP ! أحسنت 🌟`);
            updateProgressUI(window.currentSections);
            
            if(document.getElementById('lesson-search').value.trim() === '') {
                window.renderProgramUI(window.currentSections, 'student-program-view', false);
            } else { window.executeStudentSearch(); }

           window.currentUserRecord.xp = result.xp;
await updateDoc(doc(usersCol, window.currentUserRecord.username), { clickedLinks: clickedLinks, xp: result.xp });
await syncStudentLeaderboard(window.currentUserRecord.username, window.currentUserRecord);
        }
    }
};

const catConfig = {
    'lessons': { title: 'الدروس', icon: '<i class="ph-fill ph-books"></i>', bg: 'bg-blue-50/50 dark:bg-blue-900/10', text: 'text-blue-700 dark:text-blue-400', border: 'border-blue-100 dark:border-blue-900/30' },
    'exercises': { title: 'التمارين', icon: '<i class="ph-fill ph-pencil-simple"></i>', bg: 'bg-orange-50/50 dark:bg-orange-900/10', text: 'text-orange-700 dark:text-orange-400', border: 'border-orange-100 dark:border-orange-900/30' },
    'terms': { title: 'الفروض', icon: '<i class="ph-fill ph-exam"></i>', bg: 'bg-emerald-50/50 dark:bg-emerald-900/10', text: 'text-emerald-700 dark:text-emerald-400', border: 'border-emerald-100 dark:border-emerald-900/30' },
    'exams': { title: 'الاختبارات', icon: '<i class="ph-fill ph-files"></i>', bg: 'bg-purple-50/50 dark:bg-purple-900/10', text: 'text-purple-700 dark:text-purple-400', border: 'border-purple-100 dark:border-purple-900/30' },
    'past_exams': { title: 'مواضيع سابقة', icon: '<i class="ph-fill ph-certificate"></i>', bg: 'bg-indigo-50/50 dark:bg-indigo-900/10', text: 'text-indigo-700 dark:text-indigo-400', border: 'border-indigo-100 dark:border-indigo-900/30' },
    'mock_exams': { title: 'مواضيع مقترحة', icon: '<i class="ph-fill ph-file-text"></i>', bg: 'bg-amber-50/50 dark:bg-amber-900/10', text: 'text-amber-700 dark:text-amber-400', border: 'border-amber-100 dark:border-amber-900/30' }
};

const escapeHtml = (unsafeText) => {
    if (typeof unsafeText !== 'string') return '';
    return unsafeText
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
};

window.executeStudentSearch = () => {
    const searchInput = document.getElementById('lesson-search').value.trim();
    const query = searchInput.toLowerCase(); 
    const safeQuery = escapeHtml(searchInput); 
    const container = document.getElementById('student-program-view');
    
    if (query === '') { window.renderProgramUI(window.currentSections, 'student-program-view', false); return; }

    let html = `<div class="bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl rounded-[2rem] border border-blue-200 dark:border-blue-800 p-6 shadow-lg animate-[fadeInTab_0.3s_ease]">
                    <h3 class="text-xl font-black text-blue-600 dark:text-blue-400 mb-6 flex items-center gap-2"><i class="ph-bold ph-magnifying-glass"></i> نتائج البحث عن: "${safeQuery}"</h3>
                    <div class="space-y-4">`;
    let found = false; let userLevel = window.currentUserRecord.level; let clickedLinks = window.currentUserRecord.clickedLinks || [];

    window.currentSections.forEach(p => p.years.forEach(y => {
        if(y.id === userLevel) {
            y.branches.forEach(branch => {
                let cats = branch.id === 'm4_b5' ? ['past_exams', 'mock_exams'] : (branch.id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises']);
                cats.forEach(cat => {
                    let links = branch.categories[cat] || []; let conf = catConfig[cat];
                    links.forEach((lnk, lIdx) => {
                        if(lnk.title.toLowerCase().includes(query) || branch.title.toLowerCase().includes(query)) {
                            found = true; 
                            let linkId = `${branch.id}_${cat}_${lIdx}`; 
                            let isRead = clickedLinks.includes(linkId);
                            let safeUrl = lnk.url.replace(/'/g, "\\'");

                            html += `
                            <div class="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:shadow-md">
                                <div>
                                    <div class="flex items-center gap-2 mb-1">
                                        <span class="text-xs font-black bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-400 px-2 py-1 rounded">${branch.title}</span>
                                        <span class="text-xs font-black bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300 px-2 py-1 rounded flex items-center gap-1">${conf.icon} ${conf.title}</span>
                                    </div>
                                    <h4 class="font-bold text-slate-800 dark:text-white text-lg">${lnk.title}</h4>
                                </div>
                                <div class="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
                                    ${isRead ? `<span class="bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 text-xs font-black px-3 py-1.5 rounded-lg flex items-center gap-1"><i class="ph-bold ph-check"></i> مكتمل</span>` : ''}
                                    <button onclick="trackLinkClick('${branch.id}', '${cat}', ${lIdx}, '${safeUrl}')" aria-label="مشاهدة المحتوى" class="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-xl font-black shadow-sm transition flex items-center gap-2 text-sm whitespace-nowrap">
                                        مشاهدة <i class="ph-bold ph-play-circle"></i>
                                    </button>
                                </div>
                            </div>`;
                        }
                    });
                });
            });
        }
    }));
   if (!found) { html += `<div class="text-center p-8 opacity-60"><i class="ph-fill ph-magnifying-glass text-6xl text-slate-400 mb-3"></i><h4 class="text-lg font-bold text-slate-500">لا توجد نتائج مطابقة لبحثك في مستواك.</h4></div>`; }
    html += `</div></div>`; container.innerHTML = html;
};
window.adminAddLink = async (pIdx, yIdx, bIdx, cat, branchId) => {
    let title = document.getElementById(`title_${branchId}_${cat}`).value.trim(); 
    let url = document.getElementById(`url_${branchId}_${cat}`).value.trim();
    
    if(!title || !url) return showToast("يرجى إدخال العنوان والرابط", "error");
    if(!url.startsWith('http')) url = 'https://' + url;
    
    let sections = window.currentSections;
    if (!sections[pIdx].years[yIdx].branches[bIdx].categories[cat]) {
        sections[pIdx].years[yIdx].branches[bIdx].categories[cat] = [];
    }
    sections[pIdx].years[yIdx].branches[bIdx].categories[cat].push({title, url});

    let levelId = sections[pIdx].years[yIdx].id;
    let branchTitle = sections[pIdx].years[yIdx].branches[bIdx].title;
    
    let updates = window.currentUpdates || [];
    updates.push({
        id: Date.now().toString(),
        title: title,
        level: levelId,
        branch: branchTitle,
        timestamp: Date.now()
    });
    if (updates.length > 50) updates = updates.slice(updates.length - 50);

    try {
        // 1. حفظ الدرس في قاعدة البيانات أولاً
        const docRef = doc(programCol, sections[pIdx].id); 
        await updateDoc(docRef, { years: sections[pIdx].years }); 
        await updateDoc(doc(programCol, 'meta'), { latestUpdates: updates });

        // تفريغ الحقول بعد الإضافة لتسهيل إضافة درس آخر
        document.getElementById(`title_${branchId}_${cat}`).value = '';
        document.getElementById(`url_${branchId}_${cat}`).value = '';

        // 2. إرسال الإشعارات (بطريقة آمنة تماماً تتجاوز أي مشاكل)
        try {
            // جلب كل التلاميذ لتجنب مشاكل الفهرسة (Indexes) في فايربيز
            const snap = await getDocs(query(usersCol, where('role', '==', 'student')));
            let fcmTokens = [];
            
            snap.forEach(userDoc => {
                const data = userDoc.data();
                // التصفية اليدوية: يجب أن يكون التلميذ مفعلاً + في نفس المستوى + لديه مفتاح إشعارات
                if (data.approved === true && data.level === levelId && data.fcmToken) {
                    fcmTokens.push(data.fcmToken);
                }
            });

            if (fcmTokens.length > 0) {
                await sendPush({
                        title: 'أكاديمية حمانة 📚',
                        body: `تمت إضافة محتوى جديد: ${title}\n(في وحدة: ${branchTitle})`,
                        tokens: fcmTokens,
                        url: `${APP_ORIGIN}/`
                    });
                showToast(`تمت الإضافة بنجاح وإشعار ${fcmTokens.length} تلميذ 🚀`, "success");
            } else {
                showToast("تمت الإضافة بنجاح 📚 (لا يوجد تلاميذ فعلوا الإشعارات بهذا المستوى)", "success");
            }
        } catch (notifError) {
            console.error('Notification Error:', notifError);
            showToast("تمت الإضافة، لكن حدث خطأ في إرسال إشعار الهواتف", "warning");
        }

    } catch (e) { 
        console.error(e); 
        showToast("خطأ في الإضافة، تحقق من اتصالك", "error"); 
    }
};
window.adminDeleteLink = async (pIdx, yIdx, bIdx, cat, lIdx) => {
    if(await confirmAction("هل أنت متأكد من مسح هذا الرابط نهائياً؟")) {
        let sections = window.currentSections;
        sections[pIdx].years[yIdx].branches[bIdx].categories[cat].splice(lIdx, 1);
        
        const docRef = doc(programCol, sections[pIdx].id); 
        await updateDoc(docRef, { years: sections[pIdx].years }); 
        showToast("تم مسح الرابط");
    }
};

window.adminEditLinkModal = (pIdx, yIdx, bIdx, cat, lIdx) => {
    let currentLink = window.currentSections[pIdx].years[yIdx].branches[bIdx].categories[cat][lIdx];
    document.getElementById('edit-link-title').value = currentLink.title; document.getElementById('edit-link-url').value = currentLink.url;
    window.currentEditParams = { pIdx, yIdx, bIdx, cat, lIdx };
    const modal = document.getElementById('edit-modal'); modal.classList.remove('hidden'); modal.classList.add('flex');
};

window.closeEditModal = () => { document.getElementById('edit-modal').classList.add('hidden'); document.getElementById('edit-modal').classList.remove('flex'); window.currentEditParams = null; };

window.saveEditedLink = async () => {
    let newTitle = document.getElementById('edit-link-title').value.trim(); let newUrl = document.getElementById('edit-link-url').value.trim();
    if(!newTitle || !newUrl) return showToast("يرجى إدخال العنوان والرابط", "error"); if(!newUrl.startsWith('http')) newUrl = 'https://' + newUrl;
    if(window.currentEditParams) {
        let { pIdx, yIdx, bIdx, cat, lIdx } = window.currentEditParams; let sections = window.currentSections;
        sections[pIdx].years[yIdx].branches[bIdx].categories[cat][lIdx] = { title: newTitle, url: newUrl };
        
        const docRef = doc(programCol, sections[pIdx].id); 
        await updateDoc(docRef, { years: sections[pIdx].years }); 
        showToast("تم التعديل بنجاح ✏️"); closeEditModal();
    }
};

const getEmptyStateHTML = (title) => `<div class="flex flex-col items-center justify-center p-6 text-center bg-white/50 dark:bg-slate-800/30 rounded-2xl border-2 border-dashed border-slate-200 dark:border-slate-700 h-32"><i class="ph-fill ph-folder-open text-4xl text-slate-300 dark:text-slate-600 mb-2"></i><h3 class="text-sm font-black text-slate-500 dark:text-slate-400">لا يوجد ${title} حالياً</h3></div>`;

window.renderProgramUI = (sections, containerId, isAdmin, pushHistory = true) => {
    if(!sections) return; 
    window.currentSections = sections; 
    
    if (pushHistory) {
        if (isAdmin) {
            let currentState = `admin_${window.adminContentStep}_${window.adminActivePart}_${window.adminActiveYear[window.adminActivePart] || ''}_${window.adminActiveBranch[window.adminActiveYear[window.adminActivePart]] || ''}`;
            if (lastRenderState !== currentState) {
                history.pushState({ 
                    screen: 'admin-screen', 
                    section: 'content', 
                    adminStep: window.adminContentStep, 
                    adminActivePart: window.adminActivePart,
                    adminActiveYear: JSON.parse(JSON.stringify(window.adminActiveYear || {})),
                    adminActiveBranch: JSON.parse(JSON.stringify(window.adminActiveBranch || {}))
                }, "");
                lastRenderState = currentState;
            }
        } else {
            let currentState = `student_${window.studentViewMode}_${window.studentActiveBranchTab}`;
            if (lastRenderState !== currentState) {
                 history.pushState({ 
                     screen: 'app-screen', 
                     studentMode: window.studentViewMode, 
                     studentActiveBranchTab: window.studentActiveBranchTab 
                 }, "");
                 lastRenderState = currentState;
            }
        }
    }

    let html = '';
    
    if (isAdmin) {
        if (!window.adminContentStep) window.adminContentStep = 'parts';

        html += `<div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 border-b border-slate-100 dark:border-slate-700 pb-4">`;
        
        if (window.adminContentStep === 'details') {
            let part = sections.find(p => p.id === window.adminActivePart);
            let year = part.years.find(y => y.id === window.adminActiveYear[part.id]);
            let branch = year.branches.find(b => b.id === window.adminActiveBranch[year.id]);
            html += `<button onclick="window.adminContentStep='branches'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="px-5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl flex items-center gap-2 font-black text-slate-700 dark:text-slate-300 transition-all shadow-sm border border-slate-200 dark:border-slate-600"><i class="ph-bold ph-arrow-right"></i> عودة للوحدات</button>`;
            html += `<div class="text-left"><h3 class="text-2xl font-black text-blue-600 dark:text-blue-400 flex items-center justify-end gap-2">${typeof getBranchIcon === 'function' ? getBranchIcon(branch.title) : '<i class="ph-fill ph-folder"></i>'} ${branch.title}</h3><p class="text-sm font-bold text-slate-500 mt-1">${part.title} - ${year.title}</p></div>`;
        } 
        else if (window.adminContentStep === 'branches') {
            let part = sections.find(p => p.id === window.adminActivePart);
            let year = part.years.find(y => y.id === window.adminActiveYear[part.id]);
            html += `<button onclick="window.adminContentStep='years'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="px-5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl flex items-center gap-2 font-black text-slate-700 dark:text-slate-300 transition-all shadow-sm border border-slate-200 dark:border-slate-600"><i class="ph-bold ph-arrow-right"></i> عودة للسنوات</button>`;
            html += `<div class="text-left"><h3 class="text-2xl font-black text-blue-600 dark:text-blue-400 flex items-center justify-end gap-2"><i class="ph-fill ph-calendar-blank"></i> ${year.title}</h3><p class="text-sm font-bold text-slate-500 mt-1">${part.title}</p></div>`;
        } 
        else if (window.adminContentStep === 'years') {
            let part = sections.find(p => p.id === window.adminActivePart);
            html += `<button onclick="window.adminContentStep='parts'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="px-5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl flex items-center gap-2 font-black text-slate-700 dark:text-slate-300 transition-all shadow-sm border border-slate-200 dark:border-slate-600"><i class="ph-bold ph-arrow-right"></i> عودة للأطوار</button>`;
            html += `<div class="text-left"><h3 class="text-2xl font-black text-blue-600 dark:text-blue-400 flex items-center justify-end gap-2"><i class="ph-fill ph-folders"></i> ${part.title}</h3></div>`;
        } 
        else {
             html += `<button onclick="openAdminSection('accounts');" class="px-5 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl flex items-center gap-2 font-black text-slate-700 dark:text-slate-300 transition-all shadow-sm border border-slate-200 dark:border-slate-600"><i class="ph-bold ph-arrow-right"></i> العودة للإدارة (متابعة التلاميذ)</button>`;
             html += `<div class="text-left"><h3 class="text-2xl font-black text-slate-800 dark:text-white flex items-center justify-end gap-3"><i class="ph-fill ph-folders text-blue-500"></i> إدارة المحتوى والدروس</h3></div>`;
        }
        html += `</div>`;

        if (window.adminContentStep === 'parts') {
            html += `<div class="grid grid-cols-1 md:grid-cols-2 gap-6 animate-[fadeInTab_0.3s_ease]">`;
            sections.forEach((part) => {
                let bgImage = getBranchImage(part.id);
                html += `<button onclick="window.adminActivePart='${part.id}'; window.adminContentStep='years'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="relative overflow-hidden group p-8 rounded-[2rem] shadow-xl hover:-translate-y-2 transition-all duration-500 border border-slate-200 dark:border-slate-700 min-h-[220px] flex flex-col items-center justify-center text-center">
                    <div class="absolute inset-0 bg-cover bg-center z-0 transition-transform duration-700 group-hover:scale-110" style="background-image: url('${bgImage}');"></div>
                    <div class="absolute inset-0 bg-slate-900/80 group-hover:bg-slate-900/60 transition-colors duration-500 z-0"></div>
                    <div class="relative z-10 flex flex-col items-center justify-center gap-4 w-full px-4">
                        <h3 class="text-4xl md:text-5xl font-black text-white drop-shadow-lg tracking-tight group-hover:scale-105 transition-transform duration-500">${part.title}</h3>
                    </div>
                </button>`;
            });
            html += `</div>`;
        }
        else if (window.adminContentStep === 'years') {
            let part = sections.find(p => p.id === window.adminActivePart);
            html += `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 animate-[fadeInTab_0.3s_ease]">`;
            part.years.forEach((year) => {
                let bgImage = getBranchImage(part.id);
                html += `<button onclick="window.adminActiveYear['${part.id}']='${year.id}'; window.adminContentStep='branches'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="relative overflow-hidden group p-6 rounded-[2rem] shadow-xl hover:-translate-y-2 transition-all duration-500 border border-slate-200 dark:border-slate-700 min-h-[180px] flex flex-col items-center justify-center text-center">
                    <div class="absolute inset-0 bg-cover bg-center z-0 transition-transform duration-700 group-hover:scale-110" style="background-image: url('${bgImage}');"></div>
                    <div class="absolute inset-0 bg-slate-900/80 group-hover:bg-slate-900/60 transition-colors duration-500 z-0"></div>
                    <div class="relative z-10 flex flex-col items-center justify-center gap-3 w-full px-2">
                        <h3 class="text-3xl md:text-4xl font-black text-white drop-shadow-lg group-hover:scale-105 transition-transform duration-500">${year.title}</h3>
                    </div>
                </button>`;
            });
            html += `</div>`;
        }
        else if (window.adminContentStep === 'branches') {
            let part = sections.find(p => p.id === window.adminActivePart);
            let year = part.years.find(y => y.id === window.adminActiveYear[part.id]);
            html += `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 animate-[fadeInTab_0.3s_ease]">`;
            year.branches.forEach((branch) => {
                let bgImage = getBranchImage(branch.id, branch.title);
                let isTerm = branch.id.endsWith('_s1') || branch.id.endsWith('_s2') || branch.id.endsWith('_s3');
                
                let overlay = isTerm ? 'bg-slate-900/10 group-hover:bg-slate-900/0' : 'bg-slate-900/80 group-hover:bg-slate-900/60';
                let titleHtml = isTerm ? '' : `<h3 class="text-3xl md:text-4xl font-black text-white drop-shadow-lg leading-snug group-hover:scale-105 transition-transform duration-500">${branch.title}</h3>`;

                html += `<button onclick="window.adminActiveBranch['${year.id}']='${branch.id}'; window.adminContentStep='details'; window.renderProgramUI(window.currentSections, 'admin-program-view', true);" class="relative overflow-hidden group p-6 rounded-[2rem] shadow-xl hover:-translate-y-2 transition-all duration-500 border border-slate-200 dark:border-slate-700 min-h-[200px] flex flex-col items-center justify-center text-center">
                    <div class="absolute inset-0 bg-cover bg-center z-0 transition-transform duration-700 group-hover:scale-110" style="background-image: url('${bgImage}');"></div>
                    <div class="absolute inset-0 ${overlay} transition-colors duration-500 z-0"></div>
                    <div class="relative z-10 flex flex-col items-center justify-center gap-4 w-full px-2">
                        ${titleHtml}
                    </div>
                </button>`;
            });
            html += `</div>`;
        }
        else if (window.adminContentStep === 'details') {
            let pIdx = sections.findIndex(p => p.id === window.adminActivePart);
            let part = sections[pIdx];
            let yIdx = part.years.findIndex(y => y.id === window.adminActiveYear[part.id]);
            let year = part.years[yIdx];
            let bIdx = year.branches.findIndex(b => b.id === window.adminActiveBranch[year.id]);
            let branch = year.branches[bIdx];

            let cats = branch.id === 'm4_b5' ? ['past_exams', 'mock_exams'] : (branch.id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises']);
            
            html += `<div class="border-2 rounded-[2.5rem] p-5 md:p-8 bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 shadow-sm animate-[fadeInTab_0.3s_ease]">
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 md:gap-8">`;
            
            cats.forEach(cat => {
                let links = branch.categories[cat] || []; let conf = catConfig[cat];
                let linksList = links.length ? links.map((lnk, lIdx) => `<div class="flex justify-between items-center bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 shadow-sm text-sm mb-3 group interactive-card hover:border-blue-300 transition-colors">
                    <a href="${lnk.url}" target="_blank" class="${conf.text} font-bold flex-1 leading-relaxed text-right hover:underline flex items-start sm:items-center gap-3 break-words" style="word-break: break-word; white-space: normal;">
                        <div class="w-10 h-10 rounded-xl bg-slate-50 dark:bg-slate-700/50 flex items-center justify-center flex-shrink-0 mt-1 sm:mt-0 shadow-inner"><i class="ph-bold ph-link text-xl"></i></div>
                        <span class="flex-1 text-base">${lnk.title}</span>
                    </a>
                    <div class="flex gap-2 flex-shrink-0 mr-4">
                        <button onclick="adminEditLinkModal(${pIdx}, ${yIdx}, ${bIdx}, '${cat}', ${lIdx})" aria-label="تعديل الرابط" class="w-10 h-10 flex items-center justify-center text-slate-400 hover:text-white bg-slate-50 hover:bg-amber-500 dark:bg-slate-700 dark:hover:bg-amber-600 rounded-xl transition shadow-sm"><i class="ph-bold ph-pencil text-lg"></i></button>
                        <button onclick="adminDeleteLink(${pIdx}, ${yIdx}, ${bIdx}, '${cat}', ${lIdx})" aria-label="حذف الرابط" class="w-10 h-10 flex items-center justify-center text-slate-400 hover:text-white bg-slate-50 hover:bg-red-500 dark:bg-slate-700 dark:hover:bg-red-600 rounded-xl transition shadow-sm"><i class="ph-bold ph-trash text-lg"></i></button>
                    </div>
                </div>`).join('') : getEmptyStateHTML('محتوى');
                
                html += `<div class="${conf.bg} ${conf.border} p-6 rounded-[2rem] border flex flex-col h-full shadow-inner">
                    <h5 class="font-black ${conf.text} text-xl mb-5 flex items-center gap-3"><div class="w-12 h-12 rounded-full bg-white/60 dark:bg-slate-900/40 flex items-center justify-center text-2xl shadow-sm">${conf.icon}</div> ${conf.title}</h5>
                    <div class="mb-4 max-h-[400px] overflow-y-auto pr-2 scroll-smooth flex-1 custom-scrollbar">${linksList}</div>
                    <div class="mt-4 pt-6 border-t-2 border-slate-200/60 dark:border-slate-700/60 space-y-3 mt-auto">
                        <input type="text" id="title_${branch.id}_${cat}" aria-label="عنوان المحتوى" class="w-full text-sm font-bold p-4 border-2 border-slate-200 dark:border-slate-600 rounded-xl outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/30 bg-white dark:bg-slate-900 text-slate-700 dark:text-white transition-all shadow-sm" placeholder="عنوان المحتوى الجديد...">
                        <input type="text" id="url_${branch.id}_${cat}" aria-label="رابط المحتوى" class="w-full text-sm p-4 border-2 border-slate-200 dark:border-slate-600 rounded-xl outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-100 dark:focus:ring-blue-900/30 bg-white dark:bg-slate-900 text-slate-600 dark:text-white text-left font-bold transition-all shadow-sm" dir="ltr" placeholder="https://...">
                        <button onclick="adminAddLink(${pIdx}, ${yIdx}, ${bIdx}, '${cat}', '${branch.id}')" aria-label="إضافة" class="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-base font-black py-4 rounded-xl transition-all shadow-lg shadow-blue-500/30 flex items-center justify-center gap-2 mt-2"><i class="ph-bold ph-plus-circle text-xl"></i> إضافة المحتوى</button>
                    </div>
                </div>`;
            });
            html += `</div></div>`;
        }

    } else {
        let clickedLinks = window.currentUserRecord ? (window.currentUserRecord.clickedLinks || []) : [];
        let userLevel = window.currentUserRecord ? window.currentUserRecord.level : null;

        if (!window.studentViewMode) window.studentViewMode = 'grid';

        if (userLevel) {
            let userYearData = null; sections.forEach(p => p.years.forEach(y => { if (y.id === userLevel) userYearData = y; }));
            
            if (userYearData && userYearData.branches && userYearData.branches.length > 0) {
                
               if (window.studentViewMode === 'grid') {
                    html += `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 animate-[fadeInTab_0.3s_ease]">`;
                    
                    userYearData.branches.forEach((branch, idx) => {
                        let color = gridColors[idx % 7];
                        let branchLinksTotal = 0; let branchLinksClicked = 0;
                        let cats = branch.id === 'm4_b5' ? ['past_exams', 'mock_exams'] : (branch.id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises']);
                        cats.forEach(cat => {
                            let links = branch.categories[cat] || []; branchLinksTotal += links.length;
                            links.forEach((_, lIdx) => { if(clickedLinks.includes(`${branch.id}_${cat}_${lIdx}`)) branchLinksClicked++; });
                        });
                        let unitProg = branchLinksTotal === 0 ? 0 : Math.round((branchLinksClicked / branchLinksTotal) * 100);
                        
                        let isTerm = branch.id.endsWith('_s1') || branch.id.endsWith('_s2') || branch.id.endsWith('_s3');
                        
                        let overlay = isTerm ? 'bg-gradient-to-t from-slate-900/90 via-slate-900/10 to-transparent' : 'bg-gradient-to-t from-slate-900/95 via-slate-900/60 to-slate-900/30 group-hover:via-slate-900/70';
                        let titleHtml = isTerm ? '' : `<h3 class="text-3xl md:text-4xl font-black drop-shadow-lg leading-tight text-white relative z-10 transition-transform duration-500 group-hover:scale-105 px-2">${branch.title}</h3>`;

                        html += `<button onclick="window.studentActiveBranchTab='${branch.id}'; window.studentViewMode='details'; window.renderProgramUI(window.currentSections, 'student-program-view', false);" class="relative p-6 md:p-8 rounded-[2rem] shadow-xl hover:shadow-2xl transition-all duration-500 flex flex-col items-center justify-center gap-4 text-center overflow-hidden group min-h-[220px] border border-white/10">
                            
                            <div class="absolute inset-0 bg-cover bg-center z-0 transition-transform duration-700 group-hover:scale-110" style="background-image: url('${getBranchImage(branch.id, branch.title)}');"></div>

                            <div class="absolute inset-0 ${overlay} z-0 transition-colors duration-500"></div>

                            ${unitProg === 100 && branchLinksTotal > 0 ? '<div class="absolute top-4 right-4 z-20 bg-emerald-500/80 backdrop-blur-md rounded-full w-8 h-8 flex items-center justify-center shadow-lg border border-emerald-300/50"><i class="ph-bold ph-check text-white text-lg"></i></div>' : ''}
                            
                            ${titleHtml}
                            
                            <div class="w-full mt-auto pt-4 text-white relative z-10 opacity-90 group-hover:opacity-100 transition-opacity">
                                <div class="flex justify-between text-xs font-black mb-2 px-1 text-slate-200"><span>التقدم</span><span>${unitProg}%</span></div>
                                <div class="w-full bg-slate-900/80 rounded-full h-2.5 shadow-inner overflow-hidden border border-white/10">
                                    <div class="bg-gradient-to-r from-blue-400 to-emerald-400 h-full rounded-full transition-all duration-1000 shadow-[0_0_10px_rgba(52,211,153,0.5)]" style="width: ${unitProg}%"></div>
                                </div>
                            </div>
                        </button>`;

                    });
                    html += `</div>`;
                } 
                else if (window.studentViewMode === 'details') {
                    html += `<div class="mb-6 flex justify-between items-center animate-[fadeInTab_0.3s_ease]">
                        <button onclick="window.studentViewMode='grid'; window.renderProgramUI(window.currentSections, 'student-program-view', false);" class="px-5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl flex items-center gap-2 font-black text-slate-700 dark:text-slate-300 transition-all shadow-sm"><i class="ph-bold ph-arrow-right"></i> عودة للوحدات</button>
                    </div>`;

                    userYearData.branches.forEach(branch => {
                        if (window.studentActiveBranchTab !== branch.id) return; 
                        
                        let branchLinksTotal = 0; let branchLinksClicked = 0;
                        let cats = branch.id === 'm4_b5' ? ['past_exams', 'mock_exams'] : (branch.id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises']);
                        
                        cats.forEach(cat => {
                            let links = branch.categories[cat] || []; branchLinksTotal += links.length;
                            links.forEach((_, lIdx) => { if(clickedLinks.includes(`${branch.id}_${cat}_${lIdx}`)) branchLinksClicked++; });
                        });
                        let unitProg = branchLinksTotal === 0 ? 0 : Math.round((branchLinksClicked / branchLinksTotal) * 100);
                        let isComp = branchLinksTotal > 0 && unitProg === 100;
                        let cardCls = isComp ? 'border-emerald-400 dark:border-emerald-600 bg-emerald-50/30 dark:bg-emerald-900/10' : 'border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-800/90';
                        
                        html += `
                        <div class="student-branch-wrapper rounded-[2.5rem] shadow-lg border-2 overflow-hidden interactive-card backdrop-blur-xl ${cardCls} animate-[fadeInTab_0.3s_ease]">
                            <div class="p-6 md:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-slate-100 dark:border-slate-700 bg-white/50 dark:bg-slate-800/50">
                                <div class="flex items-center gap-5">
                                    <div class="w-20 h-20 rounded-2xl bg-white dark:bg-slate-700 shadow-inner border border-slate-100 dark:border-slate-600 flex items-center justify-center text-5xl relative text-blue-600 dark:text-amber-400">
                                        ${getBranchIcon(branch.title)}
                                        ${isComp ? `<div class="absolute -top-3 -right-3 bg-emerald-500 text-white w-8 h-8 rounded-full flex items-center justify-center text-base font-black shadow-lg border-2 border-white dark:border-slate-800"><i class="ph-bold ph-check"></i></div>` : ''}
                                    </div>
                                    <div>
                                        <h3 class="branch-title text-3xl font-black text-slate-800 dark:text-white leading-tight">${branch.title}</h3>
                                        <p class="text-base text-slate-500 dark:text-slate-400 font-bold mt-1">تقدمك الحالي في هذا القسم</p>
                                    </div>
                                </div>
                                <div class="w-full md:w-72 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-100 dark:border-slate-700 shadow-sm">
                                    <div class="flex items-center justify-between mb-2">
                                        <span class="text-sm font-black ${isComp ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'}">إنجاز ${unitProg}%</span>
                                    </div>
                                    <div class="w-full bg-slate-100 dark:bg-slate-900 rounded-full h-3 overflow-hidden shadow-inner">
                                        <div class="${isComp ? 'bg-emerald-500' : 'bg-blue-500'} h-full transition-all duration-1000" style="width: ${unitProg}%"></div>
                                    </div>
                                </div>
                            </div>
                            <div class="p-6 md:p-8 bg-slate-50/80 dark:bg-slate-900/80">
                                <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 md:gap-8">`;

                        cats.forEach(cat => {
                            let links = branch.categories[cat] || []; let conf = catConfig[cat];
                            
                            let linksList = links.length ? links.map((lnk, lIdx) => {
                                let linkId = `${branch.id}_${cat}_${lIdx}`; 
                                let isRead = clickedLinks.includes(linkId);

                                let isHighlighted = window.highlightedLessonTitle && lnk.title.trim() === window.highlightedLessonTitle.trim();
                                let btnClass = isRead ? 'border-emerald-200 dark:border-emerald-800 shadow-sm bg-emerald-50/20' : 'border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 hover:shadow-md hover:border-blue-300';
                                
                                if (isHighlighted) {
                                    btnClass = ' ring-4 ring-yellow-400 bg-yellow-50 dark:bg-yellow-900/30 shadow-lg animate-pulse z-10 scale-[1.02] border-yellow-300 ';
                                }

                                let safeUrl = lnk.url.replace(/'/g, "\\'");
                                return `<button id="lesson-btn-${branch.id}-${cat}-${lIdx}" onclick="trackLinkClick('${branch.id}', '${cat}', ${lIdx}, '${safeUrl}')" aria-label="مشاهدة المحتوى" class="w-full flex items-center justify-between gap-3 p-4 rounded-2xl border transition-all duration-200 group/link relative overflow-hidden text-right mb-3 ${btnClass}">
                                    <div class="flex items-start sm:items-center gap-4 flex-1 w-full">
                                        <div class="w-12 h-12 flex-shrink-0 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 flex items-center justify-center text-2xl group-hover/link:bg-blue-600 group-hover/link:text-white transition-colors shadow-inner mt-1 sm:mt-0 border border-blue-100 dark:border-blue-800">
                                            <i class="ph-bold ph-play-circle"></i>
                                        </div>
                                        <span class="${conf.text} font-bold text-base flex-1 leading-relaxed text-right group-hover/link:underline decoration-2 underline-offset-4 break-words" style="word-break: break-word; white-space: normal;">${lnk.title}</span>
                                    </div>
                                    ${isRead && !isHighlighted ? `<span class="bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 text-xs font-black px-3 py-1.5 rounded-lg flex items-center flex-shrink-0 gap-1 ml-1 border border-emerald-200 dark:border-emerald-800"><i class="ph-bold ph-check"></i> مكتمل</span>` : ''}
                                </button>`;
                            }).join('') : getEmptyStateHTML(conf.title);
                            
                            html += `<div class="${conf.bg} ${conf.border} p-6 rounded-[2rem] border shadow-inner"><h5 class="font-black ${conf.text} text-xl mb-5 flex items-center gap-3"><div class="w-12 h-12 rounded-full bg-white/60 dark:bg-slate-900/40 flex items-center justify-center text-2xl shadow-sm">${conf.icon}</div> ${conf.title}</h5><div>${linksList}</div></div>`;
                        });
                        html += `</div></div></div>`; 
                    });
                }
            } else { html += `<div class="text-center p-12 bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm"><i class="ph-fill ph-ghost text-6xl text-slate-300 dark:text-slate-600 mb-4"></i><h3 class="text-xl font-bold text-slate-500 dark:text-slate-400">لا يوجد محتوى متاح لمستواك حالياً</h3></div>`; }
        }
    }
    document.getElementById(containerId).innerHTML = html;
};

window.upgradeStudentLevel = async (username, currentLevel) => {
    const levelProgression = {
        'm_y1': { next: 'm_y2', name: 'الثانية متوسط' },
        'm_y2': { next: 'm_y3', name: 'الثالثة متوسط' },
        'm_y3': { next: 'm_y4', name: 'الرابعة متوسط' },
        'm_y4': { next: 'h_y1', name: 'السنة أولى ثانوي' },
        'h_y1': { next: 'h_y2', name: 'السنة الثانية ثانوي' },
        'h_y2': { next: 'h_y3', name: 'السنة الثالثة ثانوي' }
    };

    if (currentLevel === 'h_y3') {
        return showToast("هذا التلميذ في السنة النهائية (البكالوريا) ولا يمكن ترقيته أكثر.", "error");
    }

    const upgradeInfo = levelProgression[currentLevel];
    if (!upgradeInfo) return showToast("مستوى غير معروف", "error");

    const studentName = username.replace(/_/g, ' ');
    let safeId = username.replace(/'/g, "\\'");

    if (await confirmAction(`🎓 هل أنت متأكد من ترقية (${studentName}) إلى [ ${upgradeInfo.name} ]؟\n\n⚠️ تحذير: سيتم تفريغ مساحة التخزين الخاصة به بالكامل (حذف تقدم الدروس، نقاط XP، الإشعارات، والدردشات القديمة) ليبدأ عاماً جديداً بصفحة بيضاء.`)) {
        showToast("جاري الترقية وتنظيف بيانات الحساب... يرجى الانتظار", "success");

        try {
            const userRef = doc(usersCol, username);
            await updateDoc(userRef, { 
                level: upgradeInfo.next,
                clickedLinks: [], 
                seenUpdates: [],  
                xp: 0,            
                streak: 0,        
                passwordResetRequest: false
            });
const studentObj = window.adminUsersList.find(u => u.id === username);
if (studentObj && studentObj.data?.approved === true) {
    await syncStudentLeaderboard(username, {
        role: 'student',
        approved: true,
        level: upgradeInfo.next,
        xp: 0
    });
}
            try {
                const messagesRef = collection(db, chatsPath, username, 'messages');
                const q = query(messagesRef, limit(100)); 
                const querySnapshot = await getDocs(q);
                querySnapshot.forEach(async (d) => { await deleteDoc(d.ref); });
                await setDoc(doc(db, chatsPath, username), { unreadAdmin: 0, unreadStudent: 0 }, { merge: true });
            } catch(chatError) {}
            
            showToast(`تمت ترقية ${studentName} إلى ${upgradeInfo.name} وتنظيف المساحة بنجاح! 🚀`, "success");
            if (typeof loadAdminPage === 'function') loadAdminPage('init');
        } catch (error) {
            showToast("حدث خطأ أثناء ترقية التلميذ", "error");
        }
    }
};

window.deleteStudentBtn = async (username) => {
    if(await confirmAction(`هل أنت متأكد من حذف الحساب "${username.replace(/_/g, ' ')}" نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`)) {
        try {
            await deleteLoginAccounts([username]);
        } catch (error) {
            return accountError(error);
        }
        try {
            await deleteDoc(doc(usersCol, username));
          await deleteDoc(doc(leaderboardCol, username)).catch(() => {});

            showToast("تم حذف الحساب بنجاح", "success");
            loadAdminPage('init');
        } catch(e) {
            showToast("حدث خطأ أثناء الحذف", "error");
        }
    }
};
window.syncAllLeaderboard = async () => {
    if (!window.currentUserRecord || window.currentUserRecord.role !== 'admin') return;
    if (!await confirmAction("هل تريد مزامنة بيانات جميع التلاميذ المفعلين إلى لوحة الشرف الآمنة الجديدة؟")) return;

    showToast("جاري مزامنة لوحة الشرف... يرجى الانتظار", "success");
    try {
        const snap = await getDocs(query(usersCol, where('role', '==', 'student'), where('approved', '==', true)));
        const docs = snap.docs;
        let syncedCount = 0;

        for (let i = 0; i < docs.length; i += 450) {
            const batch = writeBatch(db);
            const chunk = docs.slice(i, i + 450);
            chunk.forEach(d => {
                const data = d.data();
                const currentXp = typeof data.xp === 'number'
                    ? data.xp
                    : calculateProgressXP(data.level, data, window.currentSections).xp;
                batch.set(doc(leaderboardCol, d.id), {
                    displayName: d.id.replace(/_/g, ' '),
                    level: data.level || '',
                    xp: currentXp,
                    approved: true
                });
                syncedCount++;
            });
            await batch.commit();
        }
        showToast(`تمت مزامنة ${syncedCount} تلميذ إلى لوحة الشرف بنجاح 🏆`, "success");
    } catch (e) {
        console.error("Sync All Leaderboard Error:", e);
        showToast("حدث خطأ أثناء المزامنة، تحقق من الاتصال", "error");
    }
};
