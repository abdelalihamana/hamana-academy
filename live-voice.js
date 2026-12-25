// المداخلات الصوتية داخل غرفة البث (عبر Cloudflare Realtime SFU)
import { getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

const API = '/api/voice';
const PLAYERS = 6;           // الأستاذ + المتحدثون
const MAX_RETRIES = 5;

const MESSAGES = {
    not_configured: 'الصوت غير مُعدّ على الخادم بعد (مفاتيح Cloudflare)',
    wrong_project: 'خادم الصوت مربوط بمشروع Firebase آخر',
    bad_auth: 'تعذر التحقق من حسابك. أعد تسجيل الدخول',
    not_live: 'البث غير جارٍ الآن',
    not_allowed: 'لا تملك إذن الكلام الآن',
    closed: 'المداخلات الصوتية موقوفة',
    muted: 'هذا التلميذ مكتوم في الدردشة، ألغِ كتمه أولاً',
    full: 'اكتمل عدد المتحدثين. أنهِ مداخلة أحدهم أولاً',
    http_404: 'ملف الخادم api/voice.js غير مرفوع',
    NotAllowedError: 'اسمح للمتصفح باستعمال الميكروفون ثم أعد المحاولة',
    NotFoundError: 'لم يُعثر على ميكروفون في هذا الجهاز',
    no_mic: 'هذا المتصفح لا يدعم الميكروفون. افتح المنصة في Chrome أو Safari'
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

const newPeer = () => new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    bundlePolicy: 'max-bundle'
});

const waitConnected = (pc) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connection_timeout')), 12000);
    const check = () => {
        if (pc.connectionState === 'connected') { clearTimeout(timer); resolve(); }
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') { clearTimeout(timer); reject(new Error('connection_failed')); }
    };
    pc.addEventListener('connectionstatechange', check);
    check();
});

// ---------- الحالة المشتقة ----------
const speakers = () => Object.keys(s.voice.speakers);
const someoneSpeaking = () => Object.values(s.voice.speakers).some((p) => p.track);
const permitted = () => !s.teacher && Object.hasOwn(s.voice.speakers, s.me);

const wantedTracks = () => {
    const list = [];
    if (s.voice.teacher && !s.teacher) list.push({ u: 'teacher', track: s.voice.teacher.track });
    Object.entries(s.voice.speakers).forEach(([u, p]) => {
        if (p.track && u !== s.me) list.push({ u, track: p.track });
    });
    return list;
};

// ---------- مشغلات الصوت ----------
// تُنشأ أثناء ضغطة المستخدم حتى يسمح الهاتف بتشغيلها لاحقاً
const unlockPlayers = () => {
    while (s.players.length < PLAYERS) {
        const audio = new Audio();
        audio.autoplay = true;
        audio.srcObject = new MediaStream();
        audio.play().catch(() => {});
        s.players.push(audio);
    }
};

const playAudio = (audio) => audio.play().catch((error) => {
    if (s && error.name === 'NotAllowedError') { s.blocked = true; render(); }
});

const release = (entry) => {
    if (!entry.audio) return;
    entry.audio.srcObject = null;
    entry.audio = null;
};

// كتم صوت فيديو YouTube أثناء المداخلة حتى لا يُسمع الأستاذ مرتين
const setVideoMuted = (muted) => {
    if (s.videoMuted === muted) return;
    const frame = document.getElementById('lr-iframe');
    if (!frame?.src.includes('youtube.com/embed/')) return;
    frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: muted ? 'mute' : 'unMute', args: [] }), 'https://www.youtube.com');
    s.videoMuted = muted;
};

const applyAudio = () => {
    // صوت الأستاذ المباشر يُفتح فقط أثناء مداخلة، وإلا يكفي صوت البث
    s.pulled.forEach((entry) => { if (entry.audio) entry.audio.muted = entry.u === 'teacher' && !someoneSpeaking(); });
    setVideoMuted(s.on && (s.teacher || someoneSpeaking()));
};

// ---------- الاستقبال ----------
const closeReceiver = () => {
    s.pulled.forEach(release);
    s.pulled.clear();
    s.sub?.pc.close();
    s.sub = null;
};

const scheduleSync = (delay) => {
    clearTimeout(s.retryTimer);
    s.retryTimer = setTimeout(() => sync(), delay);
};

const pullMissing = async (room) => {
    if (s !== room || !room.on) return;
    const wanted = wantedTracks();
    room.pulled.forEach((entry, track) => {
        if (!wanted.some((w) => w.track === track)) { release(entry); room.pulled.delete(track); }
    });
    const missing = wanted.filter((w) => !room.pulled.has(w.track));
    if (!missing.length) return;

    if (!room.sub) {
        const sub = { pc: newPeer(), sid: null, ticket: null };
        sub.pc.addEventListener('connectionstatechange', () => {
            if (s === room && room.sub === sub && sub.pc.connectionState === 'failed') {
                closeReceiver();
                scheduleSync(1000);
            }
        });
        room.sub = sub;
    }
    const sub = room.sub;
    const stale = () => s !== room || room.sub !== sub;

    const result = await api('listen', { liveId: room.liveId, sid: sub.sid, ticket: sub.ticket, want: missing });
    if (stale()) return;
    if (result.sid) Object.assign(sub, { sid: result.sid, ticket: result.ticket });

    if (result.offer) {
        await sub.pc.setRemoteDescription(result.offer);
        await sub.pc.setLocalDescription(await sub.pc.createAnswer());
        await api('answer', { liveId: room.liveId, sid: sub.sid, ticket: sub.ticket, sdp: sub.pc.localDescription.sdp });
        if (stale()) return;
    }

    result.tracks.forEach(({ u, track, mid }) => {
        const receiver = sub.pc.getTransceivers().find((t) => t.mid === mid)?.receiver;
        const audio = room.players.find((a) => ![...room.pulled.values()].some((e) => e.audio === a));
        if (!receiver || !audio) return;
        room.pulled.set(track, { u, audio });
        audio.srcObject = new MediaStream([receiver.track]);
        playAudio(audio);
    });
    applyAudio();

    // مسار لم يجهز بعد: محاولة أخرى بعد قليل
    if (missing.some((w) => !room.pulled.has(w.track)) && room.retries++ < MAX_RETRIES) scheduleSync(1500);
    else room.retries = 0;
};

// عمليات التفاوض مع الخادم تُنفَّذ بالتتابع
const sync = () => {
    if (!s) return;
    const room = s;
    room.queue = room.queue.then(() => pullMissing(room)).catch((error) => {
        console.error('Voice listen:', error);
        if (s !== room) return;
        closeReceiver();
        if (room.retries++ < MAX_RETRIES) scheduleSync(1000 * room.retries);
        else report(error);
    });
};

// ---------- الإرسال (الميكروفون) ----------
const closeSender = () => {
    s.pubJob = null;
    s.pub?.stream.getTracks().forEach((t) => t.stop());
    s.pub?.pc.close();
    s.pub = null;
};

const startMic = async () => {
    if (!s || s.pub || s.pubJob) return;
    const room = s;
    const job = room.pubJob = {};
    const cancelled = () => s !== room || room.pubJob !== job;
    let stream, pc;
    render();
    try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no_mic'), { code: 'no_mic' });
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (cancelled()) return stream.getTracks().forEach((t) => t.stop());
        pc = newPeer();
        const transceiver = pc.addTransceiver(stream.getAudioTracks()[0], { direction: 'sendonly' });
        await pc.setLocalDescription(await pc.createOffer());
        const { mid } = transceiver;
        const result = await api('publish', { liveId: room.liveId, sdp: pc.localDescription.sdp, mid });
        if (cancelled()) throw new Error('cancelled');
        await pc.setRemoteDescription(result.answer);
        await waitConnected(pc);
        if (cancelled()) throw new Error('cancelled');
        const { at } = await api('live', { liveId: room.liveId, sid: result.sid, ticket: result.ticket, track: result.track, mid });
        if (cancelled()) {
            api('stop', { liveId: room.liveId }).catch(() => {});
            throw new Error('cancelled');
        }
        room.pub = { pc, stream, sid: result.sid, at };
        room.pubJob = null;
        pc.addEventListener('connectionstatechange', () => {
            if (s !== room || room.pub?.pc !== pc || pc.connectionState !== 'failed') return;
            stopSpeaking();
            window.showToast('انقطع الميكروفون. أعد المحاولة', 'error');
        });
    } catch (error) {
        stream?.getTracks().forEach((t) => t.stop());
        pc?.close();
        if (!cancelled()) { room.pubJob = null; report(error); }
    }
    if (s === room) { render(); applyAudio(); }
};

const stopSpeaking = () => {
    s.leaving = true;        // حتى لا يظهر تنبيه "أنهى الأستاذ مداخلتك"
    closeSender();
    const room = s;
    api('stop', { liveId: room.liveId }).catch((error) => { room.leaving = false; report(error); });
    render();
};

// ---------- أزرار اللوحة ----------
const command = (action, body) => api(action, { liveId: s.liveId, ...body }).catch(report);

const joinAudio = () => {
    unlockPlayers();
    s.on = true;
    s.retries = 0;
    sync();
};

const actions = {
    join: joinAudio,
    leave: () => {
        if (permitted() || s.pub) stopSpeaking();
        if (s.handUp) actions.lower();
        s.on = false;
        closeReceiver();
    },
    unblock: () => { s.blocked = false; s.pulled.forEach((e) => e.audio && playAudio(e.audio)); },
    raise: () => setDoc(liveDoc(s.liveId, 'hands', s.me), { at: serverTimestamp() }).catch(report),
    lower: () => deleteDoc(liveDoc(s.liveId, 'hands', s.me)).catch(report),
    talk: startMic,
    done: stopSpeaking,
    mic: () => {
        const track = s.pub?.stream.getAudioTracks()[0];
        if (track) track.enabled = !track.enabled;
    },
    // الأستاذ
    startVoice: () => { joinAudio(); startMic(); },
    stopVoice: () => {
        s.on = false;
        closeSender();
        closeReceiver();
        command('mute', { target: '*' });
        command('stop');
    },
    allow: (user) => {
        // الأستاذ يحتاج إلى تشغيل صوته ليسمع التلميذ
        if (!s.on) actions.startVoice();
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

const micOn = () => s.pub?.stream.getAudioTracks()[0]?.enabled;

const speakingLine = () => {
    const names = Object.entries(s.voice.speakers).filter(([, p]) => p.track).map(([u]) => prettyName(u));
    return names.length ? el('div', 'lv-live', `🔊 يتحدث الآن: ${names.join('، ')}`) : null;
};

const teacherView = () => {
    const parts = [];
    const controls = [];
    if (!s.on) controls.push(button('🎙️ تشغيل الصوت', 'startVoice', '', 'lv-primary'));
    else {
        if (s.pub) controls.push(button(micOn() ? '🔇 كتم ميكروفوني' : '🎤 تشغيل ميكروفوني', 'mic', '', micOn() ? '' : 'lv-danger'));
        else if (s.pubJob) controls.push(el('span', 'lv-note', 'جارٍ فتح الميكروفون...'));
        else controls.push(button('🎤 فتح ميكروفوني', 'talk', '', 'lv-primary'));
        controls.push(button('إيقاف الصوت', 'stopVoice'));
    }
    controls.push(button(s.voice.open ? 'منع المداخلات' : 'السماح بالمداخلات', 'toggleOpen'));
    if (speakers().length > 1) controls.push(button('كتم الجميع', 'muteAll', '', 'lv-danger'));
    parts.push(row(...controls));

    const list = el('div', 'lv-list');
    Object.entries(s.voice.speakers).forEach(([user, p]) => {
        list.append(row(
            el('span', 'lv-name', `${p.track ? '🔊' : '⏳'} ${prettyName(user)}`),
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
    else if (s.pub) {
        note = micOn() ? 'ميكروفونك مفتوح.' : 'ميكروفونك مكتوم.';
        controls.push(button(micOn() ? '🔇 كتم' : '🎤 إلغاء الكتم', 'mic'), button('إنهاء مداخلتي', 'done', '', 'lv-danger'));
    } else if (s.pubJob) note = 'جارٍ فتح الميكروفون...';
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
    s.voice = { open: data?.open !== false, teacher: data?.teacher || null, speakers: data?.speakers || {} };

    if (!s.teacher) {
        if (before && !permitted()) {
            const wasTalking = s.pub || s.pubJob;
            closeSender();
            if (!s.leaving) window.showToast(wasTalking ? 'أنهى الأستاذ مداخلتك' : 'سحب الأستاذ إذن الكلام', 'error');
        }
        if (!permitted()) s.leaving = false;
        else if (!before) window.showToast('سمح لك الأستاذ بالكلام 🎤');
    } else if (s.pub && s.voice.teacher && s.voice.teacher.sid !== s.pub.sid && s.voice.teacher.at > s.pub.at) {
        closeSender();       // الصوت شُغّل من جهاز آخر
    }
    cutMutedSpeakers();
    s.retries = 0;
    sync();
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
        voice: { open: true, teacher: null, speakers: {} }, hands: [], handUp: false,
        chatMuted: false, mutedUsers: new Set(), on: false, pub: null, pubJob: null, sub: null, videoMuted: false,
        pulled: new Map(), players: [], queue: Promise.resolve(), retries: 0, unsubs: []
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
    clearTimeout(room.retryTimer);
    if (room.teacher ? (room.pub || room.pubJob) : (permitted() || room.pub)) api('stop', { liveId: room.liveId }).catch(() => {});
    if (room.teacher && room.on) api('mute', { liveId: room.liveId, target: '*' }).catch(() => {});
    if (room.handUp) deleteDoc(liveDoc(room.liveId, 'hands', room.me)).catch(() => {});
    closeSender();
    closeReceiver();
    setVideoMuted(false);
    s = null;
    panel?.remove();
};

window.liveVoice = { attach, detach };

// إغلاق الصفحة أثناء الكلام: إبلاغ الخادم حتى لا يبقى المتحدث ظاهراً
window.addEventListener('pagehide', () => {
    if (!s?.pub || !lastToken) return;
    fetch(API, {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lastToken}` },
        body: JSON.stringify({ action: 'stop', liveId: s.liveId })
    });
});
