// حسابات دخول التلاميذ (للأستاذ فقط): حذفها، وإيجاد الأسماء العالقة
const admin = require('firebase-admin');

const DOMAIN = '@almojtahid.com';
const ADMIN_EMAIL = `admin${DOMAIN}`;
const PROFILES = 'physics_db/public/profiles';
const MAX_NAMES = 100;            // حد getUsers في Firebase
const NEW_ACCOUNT_MS = 10 * 60 * 1000;   // حساب يُسجَّل الآن قد لا يملك ملفاً بعد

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

// Firebase يحوّل البريد إلى حروف صغيرة، لذلك نقارن admin دون اعتبار لحالة الحروف
const validUsername = (name) => typeof name === 'string' && name.length > 0 && name.length <= 80 && !/[/@]/.test(name) && !['.', '..', 'admin'].includes(name.toLowerCase()) && !name.startsWith('__');

const profile = (name) => admin.firestore().doc(`${PROFILES}/${name}`).get();

const actions = {
    async delete({ usernames }) {
        if (!Array.isArray(usernames) || !usernames.length || usernames.length > MAX_NAMES || !usernames.every(validUsername)) return null;
        // لا نحذف أي حساب ملفه ليس ملف تلميذ
        const profiles = await Promise.all(usernames.map(profile));
        const names = usernames.filter((_, i) => !profiles[i].exists || profiles[i].data().role === 'student');
        if (!names.length) return { deleted: 0 };
        const { users } = await admin.auth().getUsers(names.map((name) => ({ email: `${name}${DOMAIN}` })));
        if (!users.length) return { deleted: 0 };
        const result = await admin.auth().deleteUsers(users.map((user) => user.uid));
        if (result.failureCount) throw result.errors[0].error;
        return { deleted: result.successCount };
    },

    async stuck() {
        const snap = await admin.firestore().collection(PROFILES).select().get();
        const known = new Set(snap.docs.map((d) => d.id.toLowerCase()));
        // تأكد أننا نقرأ قاعدة المنصة الصحيحة قبل اعتبار أي حساب عالقاً
        if (!known.has('admin')) return null;
        const names = [];
        let pageToken;
        do {
            const page = await admin.auth().listUsers(1000, pageToken);
            for (const user of page.users) {
                const email = user.email || '';
                if (!email.endsWith(DOMAIN)) continue;
                const name = email.slice(0, -DOMAIN.length);
                const fresh = Date.now() - Date.parse(user.metadata.creationTime) < NEW_ACCOUNT_MS;
                if (validUsername(name) && !known.has(name.toLowerCase()) && !fresh) names.push(name);
            }
            pageToken = page.pageToken;
        } while (pageToken);
        return { names };
    },
};

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    // فحص سريع بفتح ‎/api/accounts في المتصفح
    if (req.method === 'GET') {
        return res.status(200).json({
            ready: admin.apps.length > 0,
            firebaseProject: admin.apps.length ? cleanEnv(process.env.FIREBASE_PROJECT_ID) : null,
        });
    }
    const fail = (status, error) => res.status(status).json({ ok: false, error });
    if (req.method !== 'POST') return fail(405, 'method');
    if (!admin.apps.length) return fail(503, 'not_configured');

    let caller;
    try {
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        caller = await admin.auth().verifyIdToken(token, true);
    } catch (error) {
        console.error('Token error:', error.message);
        return fail(401, error.message.includes('"aud"') ? 'wrong_project' : 'bad_auth');
    }
    if (caller.email !== ADMIN_EMAIL) return fail(403, 'not_allowed');

    const action = req.body?.action;
    if (!Object.hasOwn(actions, action)) return fail(400, 'bad_request');
    try {
        const result = await actions[action](req.body);
        if (!result) return fail(400, 'bad_request');
        return res.status(200).json({ ok: true, ...result });
    } catch (error) {
        console.error('Accounts error:', error.code || error.message);
        return fail(500, error.code === 'auth/insufficient-permission' ? 'no_permission' : 'server_error');
    }
};
