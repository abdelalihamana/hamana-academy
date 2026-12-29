// تعيين كلمة مرور جديدة لتلميذ (للأستاذ فقط). لا تُحفظ الكلمة في أي مكان
const admin = require('firebase-admin');
const crypto = require('crypto');

const DOMAIN = '@almojtahid.com';
const ADMIN_EMAIL = `admin${DOMAIN}`;
const PROFILES = 'physics_db/public/profiles';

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

const validUsername = (name) => typeof name === 'string' && name.length > 0 && name.length <= 80 && !/[/@]/.test(name) && !['.', '..', 'admin'].includes(name) && !name.startsWith('__');

// ثمانية أرقام عشوائية: سهلة الكتابة على الهاتف
const createPassword = () => String(crypto.randomInt(0, 100000000)).padStart(8, '0');

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    // فحص سريع بفتح ‎/api/reset-password في المتصفح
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

    const username = req.body?.username;
    if (!validUsername(username)) return fail(400, 'bad_request');

    try {
        const profile = (await admin.firestore().doc(`${PROFILES}/${username}`).get()).data();
        if (!profile || profile.role !== 'student') return fail(403, 'not_allowed');
        const account = await admin.auth().getUserByEmail(`${username}${DOMAIN}`);
        const password = createPassword();
        await admin.auth().updateUser(account.uid, { password });
        return res.status(200).json({ ok: true, password });
    } catch (error) {
        if (error.code === 'auth/user-not-found') return fail(404, 'not_found');
        console.error('Reset password error:', error.code || error.message);
        return fail(500, error.code === 'auth/insufficient-permission' ? 'no_permission' : 'server_error');
    }
};
