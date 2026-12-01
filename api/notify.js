const admin = require('firebase-admin');

// دالة مساعدة لتنظيف المتغيرات من أي مسافات أو علامات تنصيص أو فاصلة زائدة
const cleanEnv = (value) => {
  if (!value) return '';
  return value.trim().replace(/,$/, '').replace(/^["']|["']$/g, '');
};

const initFirebaseAdmin = () => {
  if (admin.apps.length > 0) return true;

  const projectId = cleanEnv(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = cleanEnv(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = cleanEnv(process.env.FIREBASE_PRIVATE_KEY)
    .replace(/\\\\n/g, '\n')
    .replace(/\\n/g, '\n');

  if (!projectId || !clientEmail || !privateKey) {
    console.error('Missing Firebase Admin environment variables');
    return false;
  }

  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      }),
    });
    return true;
  } catch (error) {
    console.error('Firebase Admin Init Error:', error);
    return false;
  }
};

initFirebaseAdmin();

module.exports = async function handler(req, res) {
  // السماح بطلبات الإرسال (POST) فقط
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  if (!admin.apps.length && !initFirebaseAdmin()) {
    return res.status(500).json({
      success: false,
      error: 'Firebase Admin failed to initialize. Check FIREBASE_PRIVATE_KEY in Vercel.',
    });
  }

  try {
    const { title, body, tokens, url } = req.body || {};

    if (!tokens || tokens.length === 0) {
      return res.status(200).json({ success: true, message: 'لا يوجد تلاميذ فعلوا الإشعارات' });
    }

    const message = {
      notification: { title, body },
      data: { url: url || 'https://hamana-academy.vercel.app/' },
      tokens,
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    return res.status(200).json({ success: true, response });
  } catch (error) {
    console.error('Notification Send Error:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
};
