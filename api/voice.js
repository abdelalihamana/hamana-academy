// خادم الصوت المباشر: الوسيط الوحيد بين المتصفح وخدمة Cloudflare Realtime SFU
// مفاتيح Cloudflare لا تصل إلى المتصفح أبداً، وكل صلاحية كلام تُفحص هنا
const admin = require('firebase-admin');
const crypto = require('crypto');

const DOMAIN = '@almojtahid.com';
const ADMIN_EMAIL = `admin${DOMAIN}`;
const MAX_SPEAKERS = 4;          // أقصى عدد تلاميذ يتكلمون معاً
const PUBLIC = 'physics_db/public';

const cleanEnv = (val) => {
    if (!val) return undefined;
    return val.trim().replace(/,$/, '').replace(/^["']|["']$/g, '').trim();
};

if (!admin.apps.length) {
    try {
        const rawKey = cleanEnv(process.env.FIREBASE_PRIVATE_KEY);
        admin.initializeApp({
            credential: admin.credential.cert({
                projectId: cleanEnv(process.env.FIREBASE_PROJECT_ID),
                clientEmail: cleanEnv(process.env.FIREBASE_CLIENT_EMAIL),
                privateKey: rawKey ? rawKey.replace(/\\n/g, '\n') : undefined,
            }),
        });
    } catch (error) {
        console.error('Firebase Admin Init Error:', error);
    }
}

const cfAppId = () => cleanEnv(process.env.CF_SFU_APP_ID);
const cfSecret = () => cleanEnv(process.env.CF_SFU_APP_SECRET);

class Fail extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
        this.code = code;
    }
}

// ---------- Cloudflare ----------
const sfu = async (method, path, body) => {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/apps/${cfAppId()}${path}`, {
        method,
        headers: { Authorization: `Bearer ${cfSecret()}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.errorCode) {
        console.error('SFU error:', method, path.replace(/sessions\/[^/]+/, 'sessions/*'), response.status, data.errorCode, data.errorDescription);
        const gone = response.status === 404 || response.status === 410;
        throw new Fail(502, gone ? 'session_gone' : 'sfu_error');
    }
    return data;
};

const newSession = async () => (await sfu('POST', '/sessions/new')).sessionId;

// إغلاق المسار من جهة الخادم: يتوقف الصوت حتى لو لم يستجب متصفح التلميذ
const closeTrack = async (publication) => {
    if (!publication?.sid) return;
    try {
        await sfu('PUT', `/sessions/${publication.sid}/tracks/close`, { tracks: [{ mid: publication.mid }], force: true });
    } catch (error) {
        console.error('Close track:', error.code || error.message);
    }
};

// ---------- توقيع يثبت أن الجلسة أنشأها هذا المستخدم ----------
const sign = (...parts) => crypto.createHmac('sha256', cfSecret()).update(JSON.stringify(parts)).digest('hex');

const checkSignature = (ticket, ...parts) => {
    const expected = Buffer.from(sign(...parts));
    const received = Buffer.from(String(ticket || ''));
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) throw new Fail(403, 'bad_ticket');
};

// ---------- Firestore ----------
const db = () => admin.firestore();
const liveDoc = (liveId) => `${PUBLIC}/liveSessions/${liveId}`;
const stateRef = (liveId) => db().doc(`${liveDoc(liveId)}/voice/state`);
const handRef = (liveId, username) => db().doc(`${liveDoc(liveId)}/hands/${username}`);
const normalize = (data) => ({ open: data?.open !== false, teacher: data?.teacher || null, speakers: data?.speakers || {} });
const readState = async (liveId) => normalize((await stateRef(liveId).get()).data());

// تعديل ذري لحالة الصوت؛ لا يكتب شيئاً إذا أعادت change القيمة false
const updateState = (liveId, change) => db().runTransaction(async (transaction) => {
    const ref = stateRef(liveId);
    const state = normalize((await transaction.get(ref)).data());
    const result = change(state);
    if (result !== false) transaction.set(ref, state);
    return result;
});

const isMuted = async (liveId, username) => (await db().doc(`${liveDoc(liveId)}/muted/${username}`).get()).exists;

// ---------- التحقق من المستخدم ----------
const validUsername = (name) => typeof name === 'string' && name.length > 0 && name.length <= 80 && !/[/@]/.test(name) && !['.', '..', '*', 'teacher'].includes(name) && !name.startsWith('__');

const authenticate = async (req) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) throw new Fail(401, 'bad_auth');
    let decoded;
    try {
        decoded = await admin.auth().verifyIdToken(token);
    } catch (error) {
        console.error('Token error:', error.message);
        // رمز من مشروع Firebase مختلف عن مشروع مفاتيح الخادم
        throw new Fail(401, error.message.includes('"aud"') ? 'wrong_project' : 'bad_auth');
    }
    const email = decoded.email || '';
    // النطاق إلزامي: حساب بنطاق آخر لا يمثل أي تلميذ
    if (!email.endsWith(DOMAIN)) throw new Fail(403, 'not_allowed');
    const username = email.slice(0, -DOMAIN.length);
    const teacher = email === ADMIN_EMAIL;
    if (!teacher && !validUsername(username)) throw new Fail(403, 'not_allowed');
    return { username, teacher };
};

// البث جارٍ، والتلميذ مفعّل ومن المستوى المقصود (نفس شرط قواعد الدردشة)
const requireLive = async (user, liveId) => {
    const meta = (await db().doc(`${PUBLIC}/curriculum/meta`).get()).data() || {};
    if (!meta.liveStreamUrl || meta.liveSessionId !== liveId) throw new Fail(409, 'not_live');
    if (user.teacher) return;
    const profile = (await db().doc(`${PUBLIC}/profiles/${user.username}`).get()).data();
    const target = meta.liveStreamTarget || 'all';
    if (!profile || profile.approved !== true || (target !== 'all' && target !== profile.level)) throw new Fail(403, 'not_allowed');
};

const requireTeacher = (user) => { if (!user.teacher) throw new Fail(403, 'not_allowed'); };

// عرض صوت واحد فقط: لا فيديو ولا قنوات بيانات
const checkOffer = (sdp) => {
    if (typeof sdp !== 'string' || sdp.length > 30000 || !sdp.startsWith('v=0')) throw new Fail(400, 'bad_request');
    const media = sdp.split('\n').filter((line) => line.startsWith('m='));
    if (media.length !== 1 || !media[0].startsWith('m=audio ')) throw new Fail(400, 'bad_request');
};

const checkId = (value) => { if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) throw new Fail(400, 'bad_request'); };

// ---------- الأوامر ----------
const actions = {
    // استقبال صوت الأستاذ والمتحدثين
    async listen(user, { liveId, sid, ticket, want }) {
        if (!Array.isArray(want) || want.length > MAX_SPEAKERS + 1) throw new Fail(400, 'bad_request');
        await requireLive(user, liveId);
        const state = await readState(liveId);
        const own = user.teacher ? 'teacher' : user.username;
        const targets = [];
        for (const item of want) {
            const name = String(item?.u);
            const publication = name === 'teacher' ? state.teacher : (Object.hasOwn(state.speakers, name) ? state.speakers[name] : null);
            if (name !== own && publication?.track && publication.track === item.track) targets.push({ u: name, ...publication });
        }
        if (!targets.length) return { tracks: [] };

        if (sid) {
            checkId(sid);
            checkSignature(ticket, 'sub', liveId, user.username, sid);
        } else {
            sid = await newSession();
        }
        const data = await sfu('POST', `/sessions/${sid}/tracks/new`, {
            tracks: targets.map((t) => ({ location: 'remote', sessionId: t.sid, trackName: t.track })),
        });
        const tracks = [];
        for (const target of targets) {
            const found = (data.tracks || []).find((t) => t.trackName === target.track && !t.errorCode && t.mid);
            if (found) tracks.push({ u: target.u, track: target.track, mid: found.mid });
        }
        return {
            sid,
            ticket: sign('sub', liveId, user.username, sid),
            tracks,
            offer: data.requiresImmediateRenegotiation ? data.sessionDescription : null,
        };
    },

    async answer(user, { liveId, sid, ticket, sdp }) {
        checkId(sid);
        checkSignature(ticket, 'sub', liveId, user.username, sid);
        if (typeof sdp !== 'string' || sdp.length > 60000) throw new Fail(400, 'bad_request');
        await sfu('PUT', `/sessions/${sid}/renegotiate`, { sessionDescription: { type: 'answer', sdp } });
        return {};
    },

    // الخطوة 1 لفتح الميكروفون
    async publish(user, { liveId, sdp, mid }) {
        checkOffer(sdp);
        checkId(mid);
        await requireLive(user, liveId);
        if (!user.teacher) {
            const state = await readState(liveId);
            if (!state.open) throw new Fail(403, 'closed');
            if (!Object.hasOwn(state.speakers, user.username) || await isMuted(liveId, user.username)) throw new Fail(403, 'not_allowed');
        }
        const sid = await newSession();
        const track = `mic-${crypto.randomBytes(12).toString('hex')}`;
        const data = await sfu('POST', `/sessions/${sid}/tracks/new`, {
            sessionDescription: { type: 'offer', sdp },
            tracks: [{ location: 'local', mid, trackName: track }],
        });
        if (data.sessionDescription?.type !== 'answer' || data.tracks?.some((t) => t.errorCode)) throw new Fail(502, 'sfu_error');
        return { sid, track, ticket: sign('pub', liveId, user.username, sid, track, mid), answer: data.sessionDescription };
    },

    // الخطوة 2 بعد اتصال المتصفح: يصبح الصوت مسموعاً للبقية
    async live(user, { liveId, sid, ticket, track, mid }) {
        checkId(sid);
        checkId(track);
        checkId(mid);
        checkSignature(ticket, 'pub', liveId, user.username, sid, track, mid);
        await requireLive(user, liveId);
        const muted = !user.teacher && await isMuted(liveId, user.username);
        const publication = { sid, track, mid, at: Date.now() };

        let previous = null;
        const accepted = await updateState(liveId, (state) => {
            if (user.teacher) {
                previous = state.teacher;
                state.teacher = publication;
            } else {
                // ربما سحب الأستاذ الإذن أثناء الاتصال
                if (muted || !state.open || !Object.hasOwn(state.speakers, user.username)) return false;
                previous = state.speakers[user.username];
                state.speakers[user.username] = publication;
            }
            return true;
        });
        if (!accepted) {
            await closeTrack(publication);
            throw new Fail(403, 'not_allowed');
        }
        if (previous?.sid && previous.sid !== sid) await closeTrack(previous);
        return { at: publication.at };
    },

    // إنهاء المتحدث لصوته بنفسه
    async stop(user, { liveId }) {
        let previous = null;
        await updateState(liveId, (state) => {
            if (user.teacher) {
                if (!state.teacher) return false;
                previous = state.teacher;
                state.teacher = null;
            } else {
                if (!Object.hasOwn(state.speakers, user.username)) return false;
                previous = state.speakers[user.username];
                delete state.speakers[user.username];
            }
            return true;
        });
        await closeTrack(previous);
        return {};
    },

    // الأستاذ يسمح لتلميذ بالكلام
    async allow(user, { liveId, target }) {
        requireTeacher(user);
        if (!validUsername(target)) throw new Fail(400, 'bad_request');
        await requireLive(user, liveId);
        if (await isMuted(liveId, target)) throw new Fail(409, 'muted');

        let problem = null;
        await updateState(liveId, (state) => {
            problem = null;
            if (!state.open) problem = 'closed';
            else if (!Object.hasOwn(state.speakers, target) && Object.keys(state.speakers).length >= MAX_SPEAKERS) problem = 'full';
            if (problem) return false;
            state.speakers[target] ||= {};
            return true;
        });
        if (problem) throw new Fail(409, problem);
        await handRef(liveId, target).delete();
        return {};
    },

    // الأستاذ يكتم تلميذاً، أو الجميع عند target = '*'
    async mute(user, { liveId, target }) {
        requireTeacher(user);
        if (target !== '*' && !validUsername(target)) throw new Fail(400, 'bad_request');
        let removed = [];
        await updateState(liveId, (state) => {
            const names = target === '*' ? Object.keys(state.speakers) : [target].filter((n) => Object.hasOwn(state.speakers, n));
            removed = names.map((name) => state.speakers[name]);
            names.forEach((name) => delete state.speakers[name]);
            return names.length > 0;
        });
        await Promise.all(removed.map(closeTrack));
        if (target !== '*') await handRef(liveId, target).delete();
        return {};
    },

    // الأستاذ يفتح أو يمنع مداخلات التلاميذ كلها
    async open(user, { liveId, open }) {
        requireTeacher(user);
        await requireLive(user, liveId);
        let removed = [];
        await updateState(liveId, (state) => {
            state.open = open === true;
            removed = state.open ? [] : Object.values(state.speakers);
            if (!state.open) state.speakers = {};
            return true;
        });
        await Promise.all(removed.map(closeTrack));
        if (open !== true) {
            const hands = await db().collection(`${liveDoc(liveId)}/hands`).get();
            await Promise.all(hands.docs.map((hand) => hand.ref.delete()));
        }
        return {};
    },
};

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const configured = Boolean(cfAppId() && cfSecret());

    // فحص سريع للإعداد بفتح ‎/api/voice في المتصفح (لا يكشف أي سر)
    if (req.method === 'GET') {
        return res.status(200).json({ cloudflare: configured, firebaseProject: admin.apps.length ? cleanEnv(process.env.FIREBASE_PROJECT_ID) : null });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });

    try {
        if (!configured || !admin.apps.length) throw new Fail(503, 'not_configured');
        const user = await authenticate(req);
        const body = req.body || {};
        if (!Object.hasOwn(actions, body.action)) throw new Fail(400, 'bad_request');
        if (typeof body.liveId !== 'string' || !/^\d{1,20}$/.test(body.liveId)) throw new Fail(400, 'bad_request');
        const result = await actions[body.action](user, body);
        return res.status(200).json({ ok: true, ...result });
    } catch (error) {
        if (!error.code || !(error instanceof Fail)) console.error('Voice error:', error);
        return res.status(error.status || 500).json({ ok: false, error: error instanceof Fail ? error.code : 'server_error' });
    }
};
