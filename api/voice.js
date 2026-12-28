// خادم الصوت المباشر (Agora): يصدر رموز الدخول ويحرس صلاحيات الكلام
// الـ App Certificate لا يصل إلى المتصفح أبداً
const admin = require('firebase-admin');
const crypto = require('crypto');

let agora = null;
try { agora = require('agora-token'); } catch (error) { console.error('agora-token:', error.message); }

const DOMAIN = '@almojtahid.com';
const ADMIN_EMAIL = `admin${DOMAIN}`;
const MAX_SPEAKERS = 4;            // أقصى عدد تلاميذ يتكلمون معاً
const PUBLIC = 'physics_db/public';
const TEACHER_UID = 1;             // يطابق القيمة في live-voice.js
const LONG_TOKEN = 3 * 60 * 60;    // المستمع والأستاذ
const TALK_TOKEN = 15 * 60;        // تلميذ يتكلم، ويُجدد تلقائياً ما دام مسموحاً له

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

const appId = () => cleanEnv(process.env.AGORA_APP_ID);
const certificate = () => cleanEnv(process.env.AGORA_APP_CERTIFICATE);
const isKey = (value) => /^[0-9a-f]{32}$/i.test(value || '');

// سبب تعذر الإعداد (دون كشف أي قيمة)
const setupProblem = () => {
    if (!appId() || !certificate()) return 'missing_keys';
    if (!isKey(appId()) || !isKey(certificate())) return 'bad_keys';
    if (!agora) return 'package_missing';
    return null;
};

class Fail extends Error {
    constructor(status, code) {
        super(code);
        this.status = status;
        this.code = code;
    }
}

// رقم ثابت لكل تلميذ داخل القناة (يختلف عن رقم الأستاذ)
const uidFor = (username) => (crypto.createHash('sha256').update(username).digest().readUInt32BE(0) % 4294967000) + 2;

// ---------- Firestore ----------
const db = () => admin.firestore();
const liveDoc = (liveId) => `${PUBLIC}/liveSessions/${liveId}`;
const stateRef = (liveId) => db().doc(`${liveDoc(liveId)}/voice/state`);
const handRef = (liveId, username) => db().doc(`${liveDoc(liveId)}/hands/${username}`);
const normalize = (data) => ({ open: data?.open !== false, speakers: data?.speakers || {} });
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
const validUsername = (name) => typeof name === 'string' && name.length > 0 && name.length <= 80 && !/[/@]/.test(name) && !['.', '..', '*'].includes(name) && !name.startsWith('__');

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

const maySpeak = async (user, liveId, state) =>
    state.open && Object.hasOwn(state.speakers, user.username) && !(await isMuted(liveId, user.username));

// ---------- الأوامر ----------
const actions = {
    // رمز دخول قناة الصوت: للاستماع فقط، أو للكلام لمن يملك الإذن
    async token(user, { liveId, publish }) {
        await requireLive(user, liveId);
        const talk = publish === true;
        if (talk && !user.teacher && !(await maySpeak(user, liveId, await readState(liveId)))) throw new Fail(403, 'not_allowed');

        const uid = user.teacher ? TEACHER_UID : uidFor(user.username);
        const channel = `live-${liveId}`;
        const seconds = talk && !user.teacher ? TALK_TOKEN : LONG_TOKEN;
        const role = talk ? agora.RtcRole.PUBLISHER : agora.RtcRole.SUBSCRIBER;
        const token = agora.RtcTokenBuilder.buildTokenWithUid(appId(), certificate(), channel, uid, role, seconds, seconds);
        return { appId: appId(), channel, uid, token };
    },

    // التلميذ فتح ميكروفونه: يُعلم بقية الغرفة ليتصلوا ويسمعوه
    async live(user, { liveId }) {
        if (user.teacher) throw new Fail(400, 'bad_request');
        await requireLive(user, liveId);
        const muted = await isMuted(liveId, user.username);
        const accepted = await updateState(liveId, (state) => {
            if (muted || !state.open || !Object.hasOwn(state.speakers, user.username)) return false;
            state.speakers[user.username] = { uid: uidFor(user.username), live: true };
            return true;
        });
        if (!accepted) throw new Fail(403, 'not_allowed');
        return {};
    },

    // إنهاء التلميذ لمداخلته بنفسه
    async stop(user, { liveId }) {
        await updateState(liveId, (state) => {
            if (user.teacher || !Object.hasOwn(state.speakers, user.username)) return false;
            delete state.speakers[user.username];
            return true;
        });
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
            state.speakers[target] ||= { uid: uidFor(target), live: false };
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
        await updateState(liveId, (state) => {
            const names = target === '*' ? Object.keys(state.speakers) : [target].filter((n) => Object.hasOwn(state.speakers, n));
            names.forEach((name) => delete state.speakers[name]);
            return names.length > 0;
        });
        if (target !== '*') await handRef(liveId, target).delete();
        return {};
    },

    // الأستاذ يفتح أو يمنع مداخلات التلاميذ كلها
    async open(user, { liveId, open }) {
        requireTeacher(user);
        await requireLive(user, liveId);
        await updateState(liveId, (state) => {
            state.open = open === true;
            if (!state.open) state.speakers = {};
            return true;
        });
        if (open !== true) {
            const hands = await db().collection(`${liveDoc(liveId)}/hands`).get();
            await Promise.all(hands.docs.map((hand) => hand.ref.delete()));
        }
        return {};
    },
};

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const problem = setupProblem();

    // فحص سريع للإعداد بفتح ‎/api/voice في المتصفح (لا يكشف أي سر)
    if (req.method === 'GET') {
        return res.status(200).json({
            agora: !problem,
            ...(problem && { problem }),
            firebaseProject: admin.apps.length ? cleanEnv(process.env.FIREBASE_PROJECT_ID) : null,
        });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });

    try {
        if (problem) throw new Fail(503, problem === 'bad_keys' ? 'bad_keys' : 'not_configured');
        if (!admin.apps.length) throw new Fail(503, 'not_configured');
        const user = await authenticate(req);
        const body = req.body || {};
        if (!Object.hasOwn(actions, body.action)) throw new Fail(400, 'bad_request');
        if (typeof body.liveId !== 'string' || !/^\d{1,20}$/.test(body.liveId)) throw new Fail(400, 'bad_request');
        const result = await actions[body.action](user, body);
        return res.status(200).json({ ok: true, ...result });
    } catch (error) {
        if (!(error instanceof Fail)) console.error('Voice error:', error);
        return res.status(error.status || 500).json({ ok: false, error: error instanceof Fail ? error.code : 'server_error' });
    }
};
