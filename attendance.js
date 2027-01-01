// سجل حضور البث المباشر: تسجيل التلميذ عند دخوله، وشاشة الأستاذ، والتصدير إلى Excel
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, onSnapshot, query, where, orderBy, limit, increment, serverTimestamp, getCountFromServer } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const BEAT_MS = 60000;   // كل دقيقة تُضاف دقيقة حضور ما دامت الغرفة ظاهرة على الشاشة
const SESSIONS = 40;     // عدد الحصص المعروضة
const LEVELS = {
    m_y1: 'الأولى متوسط', m_y2: 'الثانية متوسط', m_y3: 'الثالثة متوسط', m_y4: 'الرابعة متوسط',
    h_y1: 'أولى ثانوي', h_y2: 'الثانية ثانوي', h_y3: 'الثالثة ثانوي'
};

// ملاحظة: app.js يُحمّل قبل هذا الملف، لذلك تطبيق Firebase مهيأ مسبقاً
const db = () => getFirestore();
const sessionsCol = () => collection(db(), 'physics_db', 'public', 'liveSessions');
const sessionRef = (id) => doc(db(), 'physics_db', 'public', 'liveSessions', id);
const attendanceCol = (id) => collection(db(), 'physics_db', 'public', 'liveSessions', id, 'attendance');
const rosterRef = (id) => doc(db(), 'physics_db', 'public', 'liveSessions', id, 'private', 'roster');
const profilesCol = () => collection(db(), 'physics_db', 'public', 'profiles');
const metaRef = () => doc(db(), 'physics_db', 'public', 'curriculum', 'meta');

const me = () => window.currentUserRecord;
const prettyName = (username) => String(username || '').replace(/_/g, ' ');
const levelName = (level) => level === 'all' ? 'جميع المستويات' : (LEVELS[level] || '—');

// ---------------- جهة التلميذ ----------------
let timer = null;
let current = 0;   // يتغير عند كل دخول أو خروج، لإلغاء ما بقي من دخول سابق

const stop = () => {
    current++;
    clearInterval(timer);
    timer = null;
};

const start = async (sessionId) => {
    stop();
    const user = me();
    // لا يُسجَّل الأستاذ، ولا المراقبة بحساب تلميذ
    if (!user || user.role === 'admin' || window.originalAdminRecord) return;
    const turn = current;
    const ref = doc(attendanceCol(sessionId), user.username);

    try {
        if (!(await getDoc(ref)).exists()) {
            const profile = (await getDoc(doc(profilesCol(), user.username))).data() || {};
            await setDoc(ref, { level: profile.level || '', joinedAt: serverTimestamp(), lastSeenAt: serverTimestamp(), minutes: 0 });
            window.showToast('تم تسجيل حضورك ✅', 'success');
        }
    } catch (error) {
        console.error('Attendance:', error);
        return;
    }
    if (turn !== current) return;

    timer = setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        updateDoc(ref, { minutes: increment(1), lastSeenAt: serverTimestamp() })
            .catch((error) => console.error('Attendance:', error));
    }, BEAT_MS);
};

// ---------------- عند إطلاق البث ----------------
// نحفظ قائمة من يُنتظر حضورهم الآن، حتى لا يظهر من سجّل لاحقاً غائباً عن حصة قديمة
const saveRoster = async (sessionId, target) => {
    try {
        const snap = await getDocs(query(profilesCol(), where('role', '==', 'student')));
        const students = {};
        snap.forEach((d) => {
            const data = d.data();
            if (data.approved === true && (target === 'all' || data.level === target)) students[d.id] = data.level || '';
        });
        await setDoc(rosterRef(sessionId), { students }, { merge: true });
    } catch (error) {
        console.error('Attendance roster:', error);
    }
};

window.liveAttendance = { start, stop, saveRoster };

// ---------------- شاشة الأستاذ ----------------
let root = null;
let stopWatching = null;
let view = 0;   // يمنع عرض نتيجة وصلت بعد مغادرة الشاشة
let afterDownload = null;   // ما يظهر بعد تنزيل الملف: 'ask' للتفريغ، أو 'live' ما دام البث جارياً
let redraw = null;

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

const button = (className, text, onClick) => {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
};

const toDate = (value) => value?.toDate ? value.toDate() : (value ? new Date(value) : null);
const dayText = (date) => date ? date.toLocaleDateString('ar-DZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '—';
const timeText = (date) => date ? date.toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
const minutesText = (minutes) => minutes > 0 ? `${minutes} د` : 'أقل من دقيقة';

const build = () => {
    root = el('div');
    root.id = 'attendance-modal';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'سجل الحضور');
    const card = el('div', 'at-card');
    const header = el('header', 'at-header');
    header.append(el('h2', '', 'سجل الحضور'), button('at-btn', 'إغلاق', () => close()));
    card.append(header, el('div', 'at-body'));
    root.appendChild(card);
    root.addEventListener('click', (e) => { if (e.target === root) close(); });
    document.body.appendChild(root);
};

const body = () => root.querySelector('.at-body');
const isOpen = () => root?.classList.contains('open');

const leaveView = () => {
    view++;
    afterDownload = null;
    redraw = null;
    stopWatching?.();
    stopWatching = null;
};

const close = (isFromPopState = false) => {
    if (!isOpen()) return;
    leaveView();
    root.classList.remove('open');
    document.body.style.overflow = '';
    if (!isFromPopState && history.state?.modalOpen === 'attendance-modal') history.back();
};

window.addEventListener('popstate', () => close(true));

window.openAttendanceLog = () => {
    if (me()?.role !== 'admin') return;
    if (!root) build();
    if (isOpen()) return;
    history.pushState({ ...history.state, modalOpen: 'attendance-modal' }, '');
    root.classList.add('open');
    document.body.style.overflow = 'hidden';
    showList();
};

const failed = (error) => {
    console.error('Attendance log:', error);
    body().replaceChildren(el('p', 'at-empty', 'تعذر تحميل السجل. تأكد من الاتصال ومن نشر قواعد Firestore الجديدة.'));
};

const showList = async () => {
    leaveView();
    const turn = view;
    body().replaceChildren(el('p', 'at-empty', 'جارٍ التحميل...'));
    try {
        const snap = await getDocs(query(sessionsCol(), orderBy('startedAt', 'desc'), limit(SESSIONS)));
        const sessions = [];
        // الحصص التي سبقت إضافة السجل ليس لها targets فلا تُعرض
        snap.forEach((d) => { if (d.data().targets) sessions.push({ id: d.id, ...d.data() }); });
        const counts = await Promise.all(sessions.map((s) => getCountFromServer(attendanceCol(s.id)).then((r) => r.data().count, () => null)));
        if (turn !== view) return;

        if (!sessions.length) {
            body().replaceChildren(el('p', 'at-empty', 'لا توجد حصص مسجلة بعد. تظهر هنا كل حصة تطلقها من الآن.'));
            return;
        }
        body().replaceChildren(...sessions.map((session, i) => {
            const date = toDate(session.startedAt);
            const item = button('at-session', undefined, () => showSession(session));
            const info = el('span', 'at-info');
            info.append(
                el('strong', '', `${dayText(date)} · ${timeText(date)}`),
                el('small', '', session.targets.map(levelName).join('، '))
            );
            item.append(info, el('span', 'at-count', counts[i] === null ? '—' : `الحاضرون: ${counts[i]}`));
            return item;
        }));
    } catch (error) {
        if (turn === view) failed(error);
    }
};

const table = (headings, rows) => {
    const wrap = el('div', 'at-scroll');
    const node = el('table', 'at-table');
    const head = node.createTHead().insertRow();
    headings.forEach((h) => head.appendChild(el('th', '', h)));
    const rowsBody = node.createTBody();
    rows.forEach((cells) => {
        const tr = rowsBody.insertRow();
        cells.forEach((c) => tr.appendChild(el('td', '', c)));
    });
    wrap.appendChild(node);
    return wrap;
};

const showSession = async (session) => {
    leaveView();
    const turn = view;
    body().replaceChildren(el('p', 'at-empty', 'جارٍ التحميل...'));
    try {
        const roster = (await getDoc(rosterRef(session.id))).data()?.students || null;
        if (turn !== view) return;

        // تتحدث القائمة وحدها أثناء البث
        stopWatching = onSnapshot(attendanceCol(session.id), (snap) => {
            if (turn !== view) return;
            const byName = (a, b) => a.name.localeCompare(b.name, 'ar');
            const present = snap.docs.map((d) => {
                const data = d.data({ serverTimestamps: 'estimate' });
                return { id: d.id, name: prettyName(d.id), level: levelName(data.level), joined: timeText(toDate(data.joinedAt)), minutes: data.minutes || 0 };
            }).sort(byName);
            const came = new Set(present.map((p) => p.id));
            const absent = Object.entries(roster || {}).filter(([id]) => !came.has(id))
                .map(([id, level]) => ({ id, name: prettyName(id), level: levelName(level) })).sort(byName);
            redraw = () => renderSession(session, present, absent, Boolean(roster));
            redraw();
        }, (error) => { if (turn === view) failed(error); });
    } catch (error) {
        if (turn === view) failed(error);
    }
};

const renderSession = (session, present, absent, hasRoster) => {
    const date = toDate(session.startedAt);
    const top = el('div', 'at-top');
    top.append(
        button('at-btn', 'رجوع', showList),
        button('at-btn at-primary', 'تنزيل Excel', () => downloadAndAsk(session, present, absent))
    );
    const nodes = [
        top,
        ...askPanel(session),
        el('p', 'at-title', `${dayText(date)} · ${timeText(date)} · ${session.targets.map(levelName).join('، ')}`),
        el('p', 'at-summary', hasRoster ? `الحاضرون ${present.length} من ${present.length + absent.length}` : `الحاضرون ${present.length}`),
        el('h3', 'at-present', `الحاضرون (${present.length})`),
        present.length
            ? table(['الاسم', 'المستوى', 'وقت الدخول', 'المدة'], present.map((p) => [p.name, p.level, p.joined, minutesText(p.minutes)]))
            : el('p', 'at-empty', 'لم يدخل أي تلميذ بعد.')
    ];
    if (hasRoster) {
        nodes.push(
            el('h3', 'at-absent', `الغائبون (${absent.length})`),
            absent.length ? table(['الاسم', 'المستوى'], absent.map((a) => [a.name, a.level])) : el('p', 'at-empty', 'لا يوجد غائبون.')
        );
    } else {
        nodes.push(el('p', 'at-empty', 'قائمة الغائبين غير متوفرة لهذه الحصة.'));
    }
    const scroll = body().scrollTop;
    body().replaceChildren(...nodes);
    body().scrollTop = scroll;
};

// ---------------- تفريغ السجل بعد تنزيله ----------------
const downloadAndAsk = async (session, present, absent) => {
    download(session, present, absent);
    const turn = view;
    let live = true;   // عند تعذر التأكد لا نعرض التفريغ
    try {
        const meta = (await getDoc(metaRef())).data() || {};
        live = Boolean(meta.liveStreamUrl) && meta.liveSessionId === session.id;
    } catch (error) {
        console.error('Attendance:', error);
        return;
    }
    if (turn !== view) return;
    afterDownload = live ? 'live' : 'ask';
    redraw?.();
    body().scrollTop = 0;
};

const askPanel = (session) => {
    if (!afterDownload) return [];
    const box = el('div', 'at-ask');
    if (afterDownload === 'live') {
        box.append(el('p', '', 'البث ما زال جارياً. أنهِه أولاً، ثم نزّل الملف مرة أخرى لتفريغ السجل.'));
        return [box];
    }
    const actions = el('div', 'at-actions');
    actions.append(
        button('at-btn at-danger', 'أفرغ سجل هذه الحصة', () => clearSession(session)),
        button('at-btn', 'أبقِ السجل', () => { afterDownload = null; redraw?.(); })
    );
    box.append(el('p', '', 'تأكد أن ملف Excel ظهر في التنزيلات، ثم أفرغ السجل. لا يمكن استرجاعه بعد ذلك.'), actions);
    return [box];
};

const clearSession = async (session) => {
    leaveView();
    const turn = view;
    body().replaceChildren(el('p', 'at-empty', 'جارٍ تفريغ السجل...'));
    try {
        const snap = await getDocs(attendanceCol(session.id));
        await Promise.all(snap.docs.map((d) => deleteDoc(doc(attendanceCol(session.id), d.id))));
        await deleteDoc(rosterRef(session.id));
        // تبقى وثيقة الحصة لأن رسائل دردشتها تحتها، لكنها تخرج من السجل
        await updateDoc(sessionRef(session.id), { startedAt: deleteField(), targets: deleteField() });
        window.showToast('تم تفريغ سجل الحصة', 'success');
        if (turn === view) showList();
    } catch (error) {
        console.error('Attendance clear:', error);
        window.showToast('تعذر تفريغ السجل. حاول مرة أخرى', 'error');
        if (turn === view) showList();
    }
};

// ---------------- ملف Excel (xlsx) دون مكتبات خارجية ----------------
const xml = (text) => String(text)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
});
const crc32 = (bytes) => (bytes.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

// أرشيف zip بلا ضغط
const zip = (files) => {
    const encoder = new TextEncoder();
    const parts = [], directory = [];
    let offset = 0;
    const record = (size, fields) => {
        const bytes = new Uint8Array(size);
        const data = new DataView(bytes.buffer);
        fields.forEach(([at, value, width]) => width === 4 ? data.setUint32(at, value, true) : data.setUint16(at, value, true));
        return bytes;
    };
    for (const [path, content] of files) {
        const name = encoder.encode(path), data = encoder.encode(content), crc = crc32(data);
        const local = record(30, [[0, 0x04034b50, 4], [4, 20, 2], [12, 33, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2]]);
        directory.push(record(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, 33, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, offset, 4]]), name);
        parts.push(local, name, data);
        offset += local.length + name.length + data.length;
    }
    const size = directory.reduce((n, p) => n + p.length, 0);
    const end = record(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, offset, 4]]);
    return new Blob([...parts, ...directory, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
};

const workbook = (rows) => {
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    const cell = (value, bold) => typeof value === 'number'
        ? `<c><v>${value}</v></c>`
        : `<c t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    const sheetRows = rows.map((row, i) => `<row>${row.map((v) => cell(v, i === 0)).join('')}</row>`).join('');

    return zip([
        ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`],
        ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
        ['xl/workbook.xml', `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="الحضور" sheetId="1" r:id="rId1"/></sheets></workbook>`],
        ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
        ['xl/styles.xml', `${head}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="12"/><name val="Arial"/></font><font><b/><sz val="12"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
        ['xl/worksheets/sheet1.xml', `${head}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><cols><col min="1" max="1" width="30" customWidth="1"/><col min="2" max="2" width="20" customWidth="1"/><col min="3" max="5" width="16" customWidth="1"/></cols><sheetData>${sheetRows}</sheetData></worksheet>`]
    ]);
};

const download = (session, present, absent) => {
    const rows = [['الاسم', 'المستوى', 'الحالة', 'وقت الدخول', 'المدة بالدقائق']];
    present.forEach((p) => rows.push([p.name, p.level, 'حاضر', p.joined, p.minutes]));
    absent.forEach((a) => rows.push([a.name, a.level, 'غائب', '', '']));

    const date = toDate(session.startedAt) || new Date();
    const two = (n) => String(n).padStart(2, '0');
    const link = el('a');
    link.href = URL.createObjectURL(workbook(rows));
    link.download = `حضور ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}-${two(date.getMinutes())}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
};
