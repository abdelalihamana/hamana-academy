// المداخلات الصوتية داخل غرفة البث (عبر Agora)
import { getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

const API = '/api/voice';
const SDK_URL = 'https://cdn.jsdelivr.net/npm/agora-rtc-sdk-ng@4.24.10/AgoraRTC_N-production.js';
const TEACHER_UID = 1;       // يطابق القيمة في api/voice.js

const MESSAGES = {
    not_configured: 'الصوت غير مُعدّ على الخادم بعد (مفاتيح Agora)',
    bad_keys: 'مفاتيح Agora في Vercel غير صحيحة. انسخها من جديد',
    wrong_project: 'خادم الصوت مربوط بمشروع Firebase آخر',
    bad_auth: 'تعذر التحقق من حسابك. أعد تسجيل الدخول',
    not_live: 'البث غير جارٍ الآن',
    not_allowed: 'لا تملك إذن الكلام الآن',
    closed: 'المداخلات الصوتية موقوفة',
    muted: 'هذا التلميذ مكتوم في الدردشة، ألغِ كتمه أولاً',
    full: 'اكتمل عدد المتحدثين. أنهِ مداخلة أحدهم أولاً',
    http_404: 'ملف الخادم api/voice.js غير مرفوع',
    server_error: 'خطأ في خادم الصوت. راجع سجلات Vercel',
    sdk_load: 'تعذر تحميل مكتبة الصوت. تحقق من الاتصال بالإنترنت',
    CAN_NOT_GET_GATEWAY_SERVER: 'رفض Agora الاتصال. تأكد من App ID و Certificate ومن رصيد الدقائق',
    PERMISSION_DENIED: 'اسمح للمتصفح باستعمال الميكروفون ثم أعد المحاولة',
    NotAllowedError: 'اسمح للمتصفح باستعمال الميكروفون ثم أعد المحاولة',
    DEVICE_NOT_FOUND: 'لم يُعثر على ميكروفون في هذا الجهاز',
    NotFoundError: 'لم يُعثر على ميكروفون في هذا الجهاز',
    NOT_SUPPORTED: 'تعذر فتح الميكروفون. اسمح للمتصفح باستعماله، أو افتح المنصة في Chrome أو Safari'
};

const db = () => getFirestore();
const liveDoc = (liveId, ...path) => doc(db(), 'physics_db', 'public', 'liveSessions', liveId, ...path);
const liveCol = (liveId, name) => collection(db(), 'physics_db', 'public', 'liveSessions', liveId, name);
const prettyName = (username) => String(username || '').replace(/_/g, ' ');

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

let s = null;            // حالة الصوت في الغرفة المفتوحة
let panel = null;
let lastToken = '';

const api = async (action, body) => {
    const user = getAuth().currentUser;
    if (!user) throw Object.assign(new Error('bad_auth'), { code: 'bad_auth' });
    lastToken = await user.getIdToken();
    const response = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lastToken}` },
        body: JSON.stringify({ action, ...body })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
        const code = data.error || `http_${response.status}`;
        throw Object.assign(new Error(code), { code });
    }
    return data;
};

const report = (error) => {
    console.error('Voice:', error);
    window.showToast(MESSAGES[error.code] || MESSAGES[error.name] || 'تعذر الاتصال بالصوت. أعد المحاولة', 'error');
};

// مكتبة Agora تُحمّل فقط عند استعمال الصوت
let sdkPromise = null;
const loadSdk = () => sdkPromise ||= new Promise((resolve, reject) => {
    const ready = () => {
        const sdk = window.AgoraRTC;
        sdk.setLogLevel(3);
        sdk.onAutoplayFailed = () => { if (s) { s.blocked = true; render(); } };
        resolve(sdk);
    };
    if (window.AgoraRTC) return ready();
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.onload = ready;
    script.onerror = () => {
        sdkPromise = null;
        script.remove();
        reject(Object.assign(new Error('sdk_load'), { code: 'sdk_load' }));
    };
    document.head.append(script);
});

// ---------- الحالة المشتقة ----------
const speakers = () => Object.keys(s.voice.speakers);
const someoneSpeaking = () => Object.values(s.voice.speakers).some((p) => p.live);
const permitted = () => !s.teacher && Object.hasOwn(s.voice.speakers, s.me);

// لتوفير دقائق Agora: لا اتصال إلا أثناء المداخلات
const shouldConnect = () => {
    if (!s.on) return false;
    if (s.teacher) return speakers().length > 0;
    return (permitted() && !!s.mic) || someoneSpeaking();
};
const shouldPublish = () => !!s.mic && (s.teacher || permitted());

// الأستاذ وأصحاب الإذن فقط هم من يُسمع صوتهم، مهما كان في القناة غيرهم
const audibleUid = (uid) => (uid === TEACHER_UID ? !s.teacher : Object.values(s.voice.speakers).some((p) => p.uid === uid));

// كتم صوت فيديو YouTube أثناء المداخلة حتى لا يُسمع الأستاذ مرتين
const setVideoMuted = (muted) => {
    if (s.videoMuted === muted) return;
    const frame = document.getElementById('lr-iframe');
    if (!frame?.src.includes('youtube.com/embed/')) return;
    frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: muted ? 'mute' : 'unMute', args: [] }), 'https://www.youtube.com');
    s.videoMuted = muted;
};

const applyAudio = () => setVideoMuted(s.on && (s.teacher || (!!s.client && someoneSpeaking())));

// ---------- الاتصال ----------
const closeMic = () => {
    s.mic?.close();
    s.mic = null;
};

const disconnect = async (room) => {
    const client = room.client;
    room.client = null;
    room.canPublish = false;
    room.published = false;
    room.remote.clear();
    room.playing.forEach((track) => track.stop());
    room.playing.clear();
    await client?.leave();
};

const connect = async (room) => {
    const sdk = await loadSdk();
    const publish = shouldPublish();
    const auth = await api('token', { liveId: room.liveId, publish });
    if (s !== room) return;
    const client = sdk.createClient({ mode: 'rtc', codec: 'vp8' });
    const mine = () => s === room && room.client === client;

    client.on('user-published', (user, type) => {
        if (type !== 'audio' || !mine()) return;
        room.remote.set(user.uid, user);
        reconcile();
    });
    client.on('user-unpublished', (user, type) => {
        if (type !== 'audio' || !mine()) return;
        room.playing.get(user.uid)?.stop();
        room.playing.delete(user.uid);
        room.remote.delete(user.uid);
        applyAudio();
    });
    client.on('user-left', (user) => {
        if (!mine()) return;
        room.playing.get(user.uid)?.stop();
        room.playing.delete(user.uid);
        room.remote.delete(user.uid);
        // تلميذ انقطع اتصاله ولم ينه مداخلته: يزيله جهاز الأستاذ
        if (!room.teacher) return;
        setTimeout(() => {
            if (!mine() || room.remote.has(user.uid)) return;
            const gone = Object.entries(room.voice.speakers).find(([, p]) => p.live && p.uid === user.uid);
            if (gone) command('mute', { target: gone[0] });
        }, 4000);
    });
    client.on('token-privilege-will-expire', async () => {
        try {
            const publish = room.published;
            const renewed = await api('token', { liveId: room.liveId, publish });
            if (!mine()) return;
            await client.renewToken(renewed.token);
            room.canPublish = publish;
        } catch (error) { console.error('Voice renew:', error); }
    });
    client.on('token-privilege-did-expire', () => {
        if (!mine()) return;
        room.queue = room.queue.then(() => disconnect(room)).catch(console.error);
        reconcile();
    });

    room.client = client;
    room.canPublish = publish;
    await client.join(auth.appId, auth.channel, auth.token, auth.uid);
};

// مطابقة الاتصال مع حالة الغرفة: اتصال، ثم نشر، ثم استماع
const apply = async (room) => {
    if (s !== room) return;
    if (!shouldConnect()) {
        if (room.client) await disconnect(room);
        applyAudio();
        render();
        return;
    }
    if (!room.client) await connect(room);
    if (s !== room) return disconnect(room);
    const client = room.client;

    const mic = room.mic;
    if (shouldPublish() && !room.published) {
        if (!room.canPublish) {
            const auth = await api('token', { liveId: room.liveId, publish: true });
            if (s !== room || room.client !== client) return;
            await client.renewToken(auth.token);
            room.canPublish = true;
        }
        if (s !== room || room.mic !== mic) return;
        await mic.setMuted(room.micMuted);
        await client.publish([mic]);
        room.published = true;
        if (!room.teacher) await api('live', { liveId: room.liveId });
    }
    if (s !== room || room.client !== client) return;

    for (const [uid, user] of room.remote) {
        if (audibleUid(uid) && !room.playing.has(uid)) {
            await client.subscribe(user, 'audio');
            if (s !== room || room.client !== client) return;
            user.audioTrack.play();
            room.playing.set(uid, user.audioTrack);
        } else if (!audibleUid(uid) && room.playing.has(uid)) {
            room.playing.get(uid).stop();
            room.playing.delete(uid);
            await client.unsubscribe(user, 'audio');
        }
    }
    applyAudio();
    render();
};

// العمليات تُنفَّذ بالتتابع
const reconcile = () => {
    if (!s) return;
    const room = s;
    room.queue = room.queue.then(() => apply(room)).catch(async (error) => {
        console.error('Voice:', error);
        if (s !== room) return;
        const talking = !room.teacher && room.mic;
        await disconnect(room).catch(console.error);
        if (s !== room) return;
        report(error);
        if (talking) closeMic();
        applyAudio();
        render();
    });
};

// ---------- الميكروفون ----------
const startMic = async () => {
    if (!s || s.mic || s.opening) return;
    const room = s;
    room.opening = true;
    render();
    try {
        const sdk = await loadSdk();
        const mic = await sdk.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true, encoderConfig: 'speech_standard' });
        // ربما سُحب الإذن أو أُغلقت الغرفة أثناء انتظار المتصفح
        if (s !== room || !room.opening || (!room.teacher && !permitted())) mic.close();
        else room.mic = mic;
    } catch (error) {
        if (s === room) report(error);
    }
    if (s !== room) return;
    room.opening = false;
    render();
    reconcile();
};

const stopSpeaking = () => {
    s.leaving = true;        // حتى لا يظهر تنبيه "أنهى الأستاذ مداخلتك"
    s.opening = false;
    closeMic();
    const room = s;
    api('stop', { liveId: room.liveId }).catch((error) => { room.leaving = false; report(error); });
    room.queue = room.queue.then(async () => {
        if (room.client && room.published) {
            room.published = false;
            await room.client.unpublish();
        }
    }).catch(console.error);
    reconcile();
};

// ---------- أزرار اللوحة ----------
const command = (action, body) => api(action, { liveId: s.liveId, ...body }).catch(report);

const joinAudio = () => {
    s.on = true;
    loadSdk().then(() => reconcile()).catch(report);
};

const actions = {
    join: joinAudio,
    leave: () => {
        if (permitted() || s.mic) stopSpeaking();
        if (s.handUp) actions.lower();
        s.on = false;
        reconcile();
    },
    unblock: () => { s.blocked = false; s.playing.forEach((track) => track.play()); },
    raise: () => setDoc(liveDoc(s.liveId, 'hands', s.me), { at: serverTimestamp() }).catch(report),
    lower: () => deleteDoc(liveDoc(s.liveId, 'hands', s.me)).catch(report),
    talk: startMic,
    done: stopSpeaking,
    mic: () => {
        s.micMuted = !s.micMuted;
        s.mic?.setMuted(s.micMuted).catch(report);
    },
    // الأستاذ
    startVoice: () => { joinAudio(); startMic(); },
    stopVoice: () => {
        s.on = false;
        s.opening = false;
        closeMic();
        command('mute', { target: '*' });
        reconcile();
    },
    allow: (user) => {
        // الأستاذ يحتاج إلى تشغيل صوته ليسمع التلميذ
        if (!s.on || !s.mic) actions.startVoice();
        command('allow', { target: user });
    },
    reject: (user) => deleteDoc(liveDoc(s.liveId, 'hands', user)).catch(report),
    mute: (user) => command('mute', { target: user }),
    muteAll: () => command('mute', { target: '*' }),
    toggleOpen: () => command('open', { open: !s.voice.open })
};

// ---------- العرض ----------
const button = (label, action, user, variant = '') => {
    const node = el('button', `lv-btn ${variant}`.trim(), label);
    node.type = 'button';
    node.dataset.action = action;
    if (user) node.dataset.user = user;
    return node;
};

const row = (...children) => {
    const node = el('div', 'lv-row');
    node.append(...children.filter(Boolean));
    return node;
};

const micOn = () => !s.micMuted;

const speakingLine = () => {
    const names = Object.entries(s.voice.speakers).filter(([, p]) => p.live).map(([u]) => prettyName(u));
    return names.length ? el('div', 'lv-live', `🔊 يتحدث الآن: ${names.join('، ')}`) : null;
};

const teacherView = () => {
    const parts = [];
    const controls = [];
    if (!s.on) controls.push(button('🎙️ تشغيل الصوت', 'startVoice', '', 'lv-primary'));
    else {
        if (s.mic) controls.push(button(micOn() ? '🔇 كتم ميكروفوني' : '🎤 تشغيل ميكروفوني', 'mic', '', micOn() ? '' : 'lv-danger'));
        else if (s.opening) controls.push(el('span', 'lv-note', 'جارٍ فتح الميكروفون...'));
        else controls.push(button('🎤 فتح ميكروفوني', 'talk', '', 'lv-primary'));
        controls.push(button('إيقاف الصوت', 'stopVoice'));
    }
    controls.push(button(s.voice.open ? 'منع المداخلات' : 'السماح بالمداخلات', 'toggleOpen'));
    if (speakers().length > 1) controls.push(button('كتم الجميع', 'muteAll', '', 'lv-danger'));
    parts.push(row(...controls));
    if (s.on && s.mic && !speakers().length) parts.push(el('div', 'lv-note', 'ميكروفونك جاهز. يبدأ الاتصال عندما تسمح لتلميذ.'));

    const list = el('div', 'lv-list');
    Object.entries(s.voice.speakers).forEach(([user, p]) => {
        list.append(row(
            el('span', 'lv-name', `${p.live ? '🔊' : '⏳'} ${prettyName(user)}`),
            button('كتم', 'mute', user, 'lv-danger')
        ));
    });
    s.hands.filter((user) => !Object.hasOwn(s.voice.speakers, user)).forEach((user) => {
        list.append(row(
            el('span', 'lv-name', `✋ ${prettyName(user)}`),
            button('سماح', 'allow', user, 'lv-primary'),
            button('رفض', 'reject', user)
        ));
    });
    if (list.childElementCount) parts.push(list);
    return parts;
};

const studentView = () => {
    if (!s.on) return [row(button('🎧 انضم للصوت', 'join', '', 'lv-primary'), el('span', 'lv-note', 'لتسمع المداخلات وتسأل بصوتك'))];

    const controls = [];
    let note = '';
    if (!s.voice.open) note = 'المداخلات الصوتية موقوفة حالياً.';
    else if (s.chatMuted) note = 'أوقف الأستاذ مشاركتك في هذا البث.';
    else if (permitted() && s.mic) {
        note = micOn() ? 'ميكروفونك مفتوح.' : 'ميكروفونك مكتوم.';
        controls.push(button(micOn() ? '🔇 كتم' : '🎤 إلغاء الكتم', 'mic'), button('إنهاء مداخلتي', 'done', '', 'lv-danger'));
    } else if (s.opening) note = 'جارٍ فتح الميكروفون...';
    else if (permitted()) {
        note = 'سمح لك الأستاذ بالكلام.';
        controls.push(button('🎤 ابدأ الكلام', 'talk', '', 'lv-primary'), button('إلغاء', 'done'));
    } else if (s.handUp) {
        note = 'يدك مرفوعة، انتظر الإذن.';
        controls.push(button('أنزل يدك', 'lower'));
    } else controls.push(button('✋ ارفع يدك', 'raise', '', 'lv-primary'));

    controls.push(button('مغادرة الصوت', 'leave'));
    return [row(...controls, note ? el('span', 'lv-note', note) : null)];
};

const render = () => {
    if (!s || !panel) return;
    if (s.broken) {
        panel.replaceChildren(el('div', 'lv-note', s.teacher ? 'الصوت غير متاح: تأكد من نشر قواعد Firestore الجديدة.' : 'الصوت غير متاح حالياً.'));
        return;
    }
    const parts = s.teacher ? teacherView() : studentView();
    if (s.blocked) parts.unshift(row(button('اضغط لسماع الصوت', 'unblock', '', 'lv-primary')));
    parts.push(speakingLine());
    panel.replaceChildren(...parts.filter(Boolean));
};

const buildPanel = () => {
    panel = el('div', 'lv-panel');
    panel.id = 'lr-voice';
    panel.addEventListener('click', (event) => {
        const target = event.target.closest('button[data-action]');
        if (!target || !s) return;
        actions[target.dataset.action](target.dataset.user);
        if (s) { applyAudio(); render(); }
    });
    // إعادة تحميل الفيديو تلغي كتمه، فنعيد تطبيقه بعد أن يجهز المشغل
    document.getElementById('lr-iframe')?.addEventListener('load', () => setTimeout(() => {
        if (s) { s.videoMuted = false; applyAudio(); }
    }, 1200));
};

// ---------- الربط مع الغرفة (يستدعيهما live-chat.js) ----------
const onState = (data) => {
    const before = permitted();
    s.voice = { open: data?.open !== false, speakers: data?.speakers || {} };

    if (!s.teacher) {
        if (before && !permitted()) {
            const wasTalking = !!s.mic || s.opening;
            s.opening = false;
            closeMic();
            if (!s.leaving) window.showToast(wasTalking ? 'أنهى الأستاذ مداخلتك' : 'سحب الأستاذ إذن الكلام', 'error');
        }
        if (!permitted()) s.leaving = false;
        else if (!before) window.showToast('سمح لك الأستاذ بالكلام 🎤');
    }
    cutMutedSpeakers();
    reconcile();
    applyAudio();
    render();
};

// كتم الدردشة يقطع صوت التلميذ أيضاً
const cutMutedSpeakers = () => {
    if (!s.teacher) return;
    speakers().filter((user) => s.mutedUsers.has(user)).forEach((user) => command('mute', { target: user }));
};

const attach = (liveId) => {
    detach();
    const chat = document.querySelector('#live-room .lr-chat');
    const username = window.currentUserRecord?.username;
    if (!chat || !username || window.originalAdminRecord || !window.RTCPeerConnection) return;

    if (!panel) buildPanel();
    chat.prepend(panel);
    s = {
        liveId, me: username, teacher: window.currentUserRecord.role === 'admin',
        voice: { open: true, speakers: {} }, hands: [], handUp: false,
        chatMuted: false, mutedUsers: new Set(), on: false, mic: null, micMuted: false, opening: false, videoMuted: false,
        client: null, canPublish: false, published: false, remote: new Map(), playing: new Map(),
        queue: Promise.resolve(), unsubs: []
    };

    const watch = (ref, next) => s.unsubs.push(onSnapshot(ref, next, (error) => {
        console.error('Voice data:', error);
        if (s) { s.broken = true; render(); }
    }));

    watch(liveDoc(liveId, 'voice', 'state'), (snap) => onState(snap.data()));
    if (s.teacher) {
        watch(liveCol(liveId, 'hands'), (snap) => {
            const hands = [];
            snap.forEach((d) => hands.push({ user: d.id, at: d.data().at?.toMillis?.() ?? d.data().at ?? Infinity }));
            s.hands = hands.sort((a, b) => a.at - b.at).map((h) => h.user);   // الأسبق أولاً
            render();
        });
        watch(liveCol(liveId, 'muted'), (snap) => {
            const users = new Set();
            snap.forEach((d) => users.add(d.id));
            s.mutedUsers = users;
            cutMutedSpeakers();
        });
    } else {
        watch(liveDoc(liveId, 'hands', username), (snap) => { s.handUp = snap.exists(); render(); });
        watch(liveDoc(liveId, 'muted', username), (snap) => {
            s.chatMuted = snap.exists();
            if (s.chatMuted && s.handUp) actions.lower();
            render();
        });
    }
    render();
};

const detach = () => {
    if (!s) return;
    const room = s;
    room.unsubs.forEach((unsubscribe) => unsubscribe());
    if (!room.teacher && (permitted() || room.mic)) api('stop', { liveId: room.liveId }).catch(() => {});
    if (room.teacher && room.on) api('mute', { liveId: room.liveId, target: '*' }).catch(() => {});
    if (room.handUp) deleteDoc(liveDoc(room.liveId, 'hands', room.me)).catch(() => {});
    closeMic();
    setVideoMuted(false);
    s = null;
    panel?.remove();
    room.queue = room.queue.then(() => disconnect(room)).catch(console.error);
    // فصل فوري إن كان متصلاً، دون انتظار عملية معلقة
    disconnect(room).catch(console.error);
};

window.liveVoice = { attach, detach };

// إغلاق الصفحة أثناء الكلام: إبلاغ الخادم حتى لا يبقى المتحدث ظاهراً
window.addEventListener('pagehide', () => {
    if (!s || s.teacher || !s.mic || !lastToken) return;
    fetch(API, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lastToken}` },
        body: JSON.stringify({ action: 'stop', liveId: s.liveId })
    });
});
