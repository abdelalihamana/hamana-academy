const admin = require('firebase-admin');

const cleanEnv = (val) => {
  if (!val) return undefined;
  return val.trim().replace(/,$/, '').replace(/^["']|["']$/g, '').trim();
};

if (!admin.apps.length) {
  try {
    const projectId = cleanEnv(process.env.FIREBASE_PROJECT_ID);
    const clientEmail = cleanEnv(process.env.FIREBASE_CLIENT_EMAIL);
    const rawKey = cleanEnv(process.env.FIREBASE_PRIVATE_KEY);
    const privateKey = rawKey ? rawKey.replace(/\\n/g, '\n') : undefined;

    admin.initializeApp({
      credential: admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      }),
    });
  } catch (error) {
    console.error('Firebase Admin Init Error:', error);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  if (!admin.apps.length) {
    return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
  }

  // الأستاذ وحده يرسل الإشعارات
  let caller;
  try {
    caller = await admin.auth().verifyIdToken((req.headers.authorization || '').replace(/^Bearer /, ''));
  } catch (error) {
    return res.status(401).json({ success: false, error: 'bad_auth' });
  }
  if (caller.email !== 'admin@almojtahid.com') {
    return res.status(403).json({ success: false, error: 'not_allowed' });
  }

  try {
    const { title, body, tokens, url } = req.body;

    if (!tokens || tokens.length === 0) {
      return res.status(200).json({ success: true, message: 'لا يوجد تلاميذ فعلوا الإشعارات' });
    }

    const origin = req.headers.origin || `https://${req.headers.host}`;
    const message = {
      notification: { title, body },
      data: { url: url || `${origin}/` },
      tokens: tokens,
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    return res.status(200).json({ success: true, response });
  } catch (error) {
    console.error('Notification Send Error:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};
