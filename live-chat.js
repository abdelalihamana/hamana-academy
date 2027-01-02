// غرفة البث المباشر: الفيديو + دردشة فورية بين التلاميذ الحاضرين والأستاذ
import { getFirestore, collection, doc, getDoc, setDoc, addDoc, deleteDoc, onSnapshot, query, orderBy, limitToLast, serverTimestamp, arrayUnion, where, limit, writeBatch, getDocsFromServer } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const MAX_LENGTH = 300;      // أقصى طول للرسالة
const SHOWN_MESSAGES = 60;   // آخر الرسائل المعروضة
const COOLDOWN_MS = 3000;    // مهلة التلميذ بين رسالتين
const IMAGE_COOLDOWN_MS = 10000; // مهلة التلميذ بين صورتين


// ملاحظة: app.js يُحمّل قبل هذا الملف، لذلك تطبيق Firebase مهيأ مسبقاً
const db = () => getFirestore();
const metaRef = () => doc(db(), 'physics_db', 'public', 'curriculum', 'meta');
const roomRef = (id) => doc(db(), 'physics_db', 'public', 'liveSessions', id);
const messagesCol = (id) => collection(db(), 'physics_db', 'public', 'liveSessions', id, 'messages');
const mutedCol = (id) => collection(db(), 'physics_db', 'public', 'liveSessions', id, 'muted');


let root = null;
let state = null;            // حالة الغرفة المفتوحة
let lastSentAt = 0;
let lastImageAt = 0;
let attachment = null;       // الصورة المرفقة بحقل الكتابة

const me = () => window.currentUserRecord;
const isTeacher = () => me()?.role === 'admin';
const prettyName = (username) => String(username || '').replace(/_/g, ' ');

// إنشاء عنصر دون innerHTML حتى لا يستطيع أحد حقن أكواد في الرسائل
const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

// يُستدعى من startLiveStream قبل إظهار البث للتلاميذ
window.prepareLiveRoom = async () => {
    const meta = (await getDoc(metaRef())).data() || {};
    const target = document.getElementById('admin-live-level')?.value || 'all';
    // تغيير الرابط أثناء بث قائم يحافظ على نفس الدردشة
    if (meta.liveStreamUrl && meta.liveSessionId) {
        setDoc(roomRef(meta.liveSessionId), { targets: arrayUnion(target) }, { merge: true }).catch((error) => console.error(error));
        window.liveAttendance?.saveRoster(meta.liveSessionId, target);
        return meta.liveSessionId;
    }
    const sessionId = Date.now().toString();
    try {
        await setDoc(roomRef(sessionId), { chatClosed: false, startedAt: serverTimestamp(), targets: [target] });
    } catch (error) {
        console.error('Live room error:', error);
        window.showToast('سيبدأ البث دون دردشة. تأكد من إضافة قواعد Firestore', 'error');
        return '';
    }
    window.liveAttendance?.saveRoster(sessionId, target);
    return sessionId;
};

const build = () => {
    root = el('div');
    root.id = 'live-room';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'غرفة البث المباشر');
    root.innerHTML = `
        <header class="lr-header">
            <div class="lr-title"><span class="lr-dot"></span> البث المباشر</div>
            <div class="lr-actions">
                <button type="button" class="lr-btn" id="lr-toggle-chat" hidden></button>
                <button type="button" class="lr-btn" id="lr-toggle-images" hidden></button>
                <a class="lr-btn" id="lr-external" target="_blank" rel="noopener">نافذة خارجية</a>
                <button type="button" class="lr-btn lr-close" id="lr-close">خروج</button>
            </div>
        </header>
        <div class="lr-body">
            <section class="lr-video">
                <iframe id="lr-iframe" title="البث المباشر" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
                <div id="lr-video-note" hidden>
                    <p id="lr-video-text"></p>
                    <a id="lr-join" target="_blank" rel="noopener">افتح البث</a>
                </div>
            </section>
            <section class="lr-chat">
                <div class="lr-messages" id="lr-messages" aria-live="polite"></div>
                <div class="lr-status" id="lr-status" hidden></div>
                <form class="lr-form" id="lr-form">
                    <input id="lr-input" type="text" autocomplete="off" maxlength="${MAX_LENGTH}" placeholder="اكتب رسالتك..." aria-label="رسالة الدردشة">
                    <button type="submit" id="lr-send">إرسال</button>
                </form>
            </section>
        </div>`;
    document.body.appendChild(root);

    attachment = window.chatImages?.composer() || null;
    if (attachment) {
        const form = root.querySelector('#lr-form');
        form.before(attachment.preview);
        form.prepend(attachment.pick, attachment.input);
    }
    root.querySelector('#lr-toggle-images').addEventListener('click', toggleImages);
    // الضغط على صورة أو زر داخل الرسائل لا يُغلق لوحة المفاتيح، فلا تتحرك القائمة وتضيع الضغطة
    root.querySelector('#lr-messages').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

    root.querySelector('#lr-close').addEventListener('click', () => window.closeLiveRoom());
    root.querySelector('#lr-form').addEventListener('submit', (e) => { e.preventDefault(); send(); });
    root.querySelector('#lr-toggle-chat').addEventListener('click', toggleChat);

    // تصغير الغرفة عند ظهور لوحة مفاتيح الهاتف حتى يبقى حقل الكتابة ظاهراً
    const viewport = window.visualViewport;
    if (viewport) {
        const fit = () => {
            root.style.height = `${viewport.height}px`;
            root.style.top = `${viewport.offsetTop}px`;
        };
        viewport.addEventListener('resize', fit);
        viewport.addEventListener('scroll', fit);
        fit();
    }
};

const $ = (id) => root.querySelector(`#${id}`);

window.openLiveRoom = () => {
    if (!me()) return;
    if (!window.currentLiveUrl) return window.showToast('لا يوجد بث حالياً', 'error');
    if (!root) build();
    if (state) return;

    state = { url: null, sessionId: null, ended: false, chatClosed: false, studentImages: false, muted: false, mutedUsers: new Set(), thumbs: new Map(), messages: [], roomSubs: [], metaSub: null, loadError: false };

    history.pushState({ ...history.state, modalOpen: 'live-room' }, '');
    root.classList.add('flex');
    document.body.style.overflow = 'hidden';
    $('lr-input').value = '';
    attachment?.clear();
    render();

    state.metaSub = onSnapshot(metaRef(), (snap) => {
        const meta = snap.data() || {};
        const target = meta.liveStreamTarget || 'all';
        const allowed = isTeacher() || target === 'all' || target === me().level;

        if (!meta.liveStreamUrl || !allowed) {
            state.ended = true;
            showVideo('');
            leaveSession();
            render();
            return;
        }
        state.ended = false;
        showVideo(meta.liveStreamUrl);
        joinSession(meta.liveSessionId || null);
        render();
    }, (error) => console.error('Live meta error:', error));
};

window.closeLiveRoom = (isFromPopState = false) => {
    if (!state) return;
    state.metaSub?.();
    window.chatImages?.closeViewer();
    attachment?.clear();
    leaveSession();
    state = null;
    root.classList.remove('flex');
    $('lr-iframe').src = '';
    document.body.style.overflow = '';
    if (!isFromPopState && history.state?.modalOpen === 'live-room') history.back();
};

const showVideo = (url) => {
    if (state.url === url) return;
    state.url = url;

    const frame = $('lr-iframe');
    const note = $('lr-video-note');
    const external = /zoom\.us|meet\.google\.com|teams\.(microsoft|live)/.test(url);

    $('lr-external').hidden = !url;
    $('lr-external').href = url || '#';
    frame.hidden = !url || external;
    note.hidden = Boolean(url) && !external;
    let source = url && !external ? window.convertUrlToEmbed(url) : '';
    // يسمح بكتم صوت YouTube أثناء المداخلات الصوتية
    if (source.includes('youtube.com/embed/')) source += '&enablejsapi=1';
    frame.src = source;
    $('lr-video-text').textContent = url ? 'هذا البث يُفتح في تطبيق خارجي، ثم ارجع إلى هنا للدردشة.' : 'انتهى البث المباشر. شكراً لحضوركم.';
    $('lr-join').hidden = !url;
    $('lr-join').href = url || '#';
};

const leaveSession = () => {
    state.roomSubs.forEach((unsubscribe) => unsubscribe());
    state.roomSubs = [];
    state.sessionId = null;
    window.liveVoice?.detach();
    window.liveAttendance?.stop();
};

const joinSession = (sessionId) => {
    if (sessionId === state.sessionId) return;
    leaveSession();
    attachment?.clear();
    Object.assign(state, { sessionId, messages: [], thumbs: new Map(), chatClosed: false, studentImages: false, muted: false, mutedUsers: new Set(), loadError: false });
    if (!sessionId) return;
    window.liveVoice?.attach(sessionId);
    window.liveAttendance?.start(sessionId);

    const onError = (error) => {
        console.error('Live chat error:', error);
        state.loadError = true;
        render();
    };

    state.roomSubs.push(onSnapshot(roomRef(sessionId), (snap) => {
        state.chatClosed = snap.data()?.chatClosed === true;
        state.studentImages = snap.data()?.studentImages === true;
        render();
    }, onError));

    state.roomSubs.push(onSnapshot(query(messagesCol(sessionId), orderBy('createdAt'), limitToLast(SHOWN_MESSAGES)), (snap) => {
        const list = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
        state.messages = list;
        render();
    }, onError));

    // الأستاذ يرى كل المكتومين، والتلميذ يرى حالته فقط
    if (isTeacher()) {
        state.roomSubs.push(onSnapshot(mutedCol(sessionId), (snap) => {
            const users = new Set();
            snap.forEach((d) => users.add(d.id));
            state.mutedUsers = users;
            render();
        }, onError));
    } else {
        state.roomSubs.push(onSnapshot(doc(mutedCol(sessionId), me().username), (snap) => {
            state.muted = snap.exists();
            render();
        }, onError));
    }
};

// سبب منع الكتابة، أو نص فارغ إذا كانت الدردشة متاحة
const blockReason = () => {
    if (state.ended) return 'انتهى البث، وأُغلقت الدردشة.';
    if (state.loadError) return 'تعذر الاتصال بالدردشة. أغلق الغرفة وافتحها من جديد.';
    if (!state.sessionId) return 'الدردشة غير متاحة لهذا البث.';
    if (window.originalAdminRecord) return 'وضع المراقبة: لا يمكن الكتابة باسم التلميذ.';
    if (isTeacher()) return '';
    if (state.muted) return 'أوقف الأستاذ مراسلتك في هذا البث.';
    if (state.chatClosed) return 'أوقف الأستاذ الدردشة مؤقتاً.';
    return '';
};

const render = () => {
    if (!state) return;
    const reason = blockReason();
    $('lr-status').textContent = reason || (state.chatClosed ? 'الدردشة موقوفة عند التلاميذ.' : '');
    $('lr-status').hidden = !$('lr-status').textContent;
    $('lr-input').disabled = Boolean(reason);
    $('lr-send').disabled = Boolean(reason);

    const toggle = $('lr-toggle-chat');
    toggle.hidden = !isTeacher() || !state.sessionId;
    toggle.textContent = state.chatClosed ? 'تشغيل الدردشة' : 'إيقاف الدردشة';

    const imagesButton = $('lr-toggle-images');
    imagesButton.hidden = !attachment || !isTeacher() || !state.sessionId;
    imagesButton.textContent = state.studentImages ? 'منع الصور' : 'السماح بالصور';
    imagesButton.title = state.studentImages ? 'منع التلاميذ من إرسال الصور' : 'السماح للتلاميذ بإرسال الصور';

    if (attachment) {
        const canAttach = Boolean(state.sessionId) && (isTeacher() || state.studentImages);
        attachment.pick.hidden = !canAttach;
        attachment.pick.disabled = Boolean(reason);
        if (!canAttach || reason) attachment.clear();
    }

    const box = $('lr-messages');
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const oldTop = box.scrollTop;
    box.replaceChildren();

    if (!state.messages.length) {
        box.appendChild(el('p', 'lr-empty', 'لا توجد رسائل بعد. رحّب بزملائك!'));
        return;
    }

    state.messages.forEach((m) => {
        const fromTeacher = m.role === 'admin';
        const mine = m.sender === me().username;
        const item = el('div', `lr-msg${fromTeacher ? ' lr-teacher' : ''}${mine ? ' lr-mine' : ''}`);
        item.appendChild(el('div', 'lr-name', fromTeacher ? 'الأستاذ' : prettyName(m.sender)));
        if (m.image && window.chatImages) {
            // نحتفظ بالصورة نفسها بين التحديثات حتى لا ترمش
            if (!state.thumbs.has(m.id)) state.thumbs.set(m.id, window.chatImages.thumb(m.image));
            item.appendChild(state.thumbs.get(m.id));
        }
        if (m.text) {
            const text = el('div', 'lr-text', m.text);
            text.dir = 'auto';
            item.appendChild(text);
        }

        if (isTeacher()) {
            const tools = el('div', 'lr-tools');
            const remove = el('button', '', 'حذف');
            remove.type = 'button';
            remove.addEventListener('click', () => run(deleteDoc(doc(messagesCol(state.sessionId), m.id))));
            tools.appendChild(remove);

            if (!fromTeacher) {
                const isMuted = state.mutedUsers.has(m.sender);
                const mute = el('button', '', isMuted ? 'إلغاء الكتم' : 'كتم');
                mute.type = 'button';
                mute.addEventListener('click', () => {
                    const ref = doc(mutedCol(state.sessionId), m.sender);
                    run(isMuted ? deleteDoc(ref) : setDoc(ref, { mutedAt: serverTimestamp() }));
                });
                tools.appendChild(mute);
            }
            item.appendChild(tools);
        }
        box.appendChild(item);
    });

    box.scrollTop = nearBottom ? box.scrollHeight : oldTop;
};

// حذف صور دردشة البثوث المنتهية لتفريغ التخزين (البث الجاري لا يُمس)
const deleteEndedImages = async (progress) => {
    const meta = (await getDoc(metaRef())).data() || {};
    const running = meta.liveStreamUrl ? meta.liveSessionId : null;
    const all = await getDocsFromServer(collection(db(), 'physics_db', 'public', 'liveSessions'));
    const ended = all.docs.filter((d) => d.id !== running);
    let deleted = 0;
    for (let i = 0; i < ended.length; i++) {
        progress(`جارٍ الحذف... البث ${i + 1} من ${ended.length}`);
        // رسائل الصور فقط، على دفعات
        const withImage = query(messagesCol(ended[i].id), where('image', '>', ''), limit(30));
        for (;;) {
            const snap = await getDocsFromServer(withImage);
            if (snap.empty) break;
            const batch = writeBatch(db());
            snap.forEach((d) => batch.delete(d.ref));
            await batch.commit();
            deleted += snap.size;
        }
    }
    return deleted;
};

window.askDeleteLiveImages = () => {
    const host = document.getElementById('live-images-confirm');
    if (me()?.role !== 'admin' || !window.chatImages || !host || host.firstChild) return;
    host.appendChild(window.chatImages.confirmBar(
        'ستُحذف صور دردشة كل البثوث المنتهية، مع التعليق المرفق بكل صورة. لا يمكن استرجاعها. صور البث الجاري لا تُحذف.',
        async (progress) => {
            const count = await deleteEndedImages(progress);
            window.showToast(count ? `حُذفت صور البثوث المنتهية (العدد: ${count})` : 'لا توجد صور في البثوث المنتهية', 'success');
        }));
    host.scrollIntoView({ block: 'center', behavior: 'smooth' });
};

const run = (promise) => promise.catch((error) => {
    console.error(error);
    window.showToast('تعذر تنفيذ الإجراء', 'error');
});

const toggleChat = () => run(setDoc(roomRef(state.sessionId), { chatClosed: !state.chatClosed }, { merge: true }));

const toggleImages = () => run(setDoc(roomRef(state.sessionId), { studentImages: !state.studentImages }, { merge: true }));

const send = async () => {
    if (!state || blockReason()) return;
    if (attachment?.busy) return window.showToast('انتظر قليلاً، الصورة قيد التجهيز', 'error');
    const input = $('lr-input');
    const text = input.value.trim().slice(0, MAX_LENGTH);
    const image = attachment?.data || '';
    if (!text && !image) return;

    if (!isTeacher()) {
        const wait = COOLDOWN_MS - (Date.now() - lastSentAt);
        if (wait > 0) return window.showToast(`انتظر ${Math.ceil(wait / 1000)} ثوانٍ قبل الرسالة التالية`, 'error');
        const imageWait = image ? IMAGE_COOLDOWN_MS - (Date.now() - lastImageAt) : 0;
        if (imageWait > 0) return window.showToast(`انتظر ${Math.ceil(imageWait / 1000)} ثوانٍ قبل الصورة التالية`, 'error');
    }
    lastSentAt = Date.now();
    if (image) lastImageAt = Date.now();
    input.value = '';
    attachment?.clear();
    const sessionId = state.sessionId;
    const box = $('lr-messages');
    box.scrollTop = box.scrollHeight;

    try {
        const message = {
            sender: me().username,
            role: isTeacher() ? 'admin' : 'student',
            text,
            createdAt: serverTimestamp()
        };
        if (image) message.image = image;
        await addDoc(messagesCol(sessionId), message);
    } catch (error) {
        console.error('Send error:', error);
        if (!input.value) input.value = text;
        window.showToast(image ? 'لم تُرسل الصورة. اخترها من جديد' : 'لم تُرسل الرسالة. تأكد من الاتصال', 'error');
    }
};
