// الصور في الدردشة: تصغير قبل الإرسال، معاينة، تكبير، وتأكيد الحذف
// تُحفظ الصورة داخل رسالة Firestore نفسها (بعد ضغطها) فلا حاجة إلى خدمة تخزين مدفوعة
const MAX_DATA = 400000;                 // أقصى طول للصورة المحفوظة (يطابق قواعد Firestore)
const MAX_FILE = 25 * 1024 * 1024;       // أكبر ملف نقبله من الهاتف قبل التصغير
const SAFE_IMAGE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};
const button = (className, label, onClick) => {
    const node = el('button', className, label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
};
const icon = (name) => el('i', `ph-bold ${name}`);
const toast = (message) => window.showToast?.(message, 'error');

// لا نعرض إلا الصور التي أنتجها هذا الملف
const isValid = (data) => typeof data === 'string' && data.length <= MAX_DATA && SAFE_IMAGE.test(data);

const load = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    image.src = url;
});

const compress = async (file) => {
    if (file.size > MAX_FILE) throw new Error('size');
    const image = await load(file);
    const canvas = document.createElement('canvas');
    // نبدأ بأوضح نسخة ثم نصغّر حتى تدخل في الحد
    for (const [side, quality] of [[1600, .75], [1280, .7], [1024, .65], [800, .6], [640, .55], [480, .5]]) {
        const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';      // خلفية بيضاء للصور الشفافة
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', quality);
        if (isValid(data)) return data;
    }
    throw new Error('size');
};

// ===== تكبير الصورة =====
let viewer = null;
let skipPop = false;

const hideViewer = () => { viewer?.remove(); viewer = null; };

const closeViewer = () => {
    if (!viewer) return;
    hideViewer();
    if (history.state?.modalOpen === 'ci-viewer') { skipPop = true; history.back(); }
};

const openViewer = (data) => {
    if (viewer || !isValid(data)) return;
    document.activeElement?.blur();      // إخفاء لوحة المفاتيح حتى تظهر الصورة كاملة
    viewer = el('div', 'ci-viewer');
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-label', 'عرض الصورة');

    const stage = el('div', 'ci-stage');
    const image = el('img');
    image.src = data;
    image.alt = 'صورة من الدردشة';
    image.addEventListener('click', () => stage.classList.toggle('zoom'));
    stage.appendChild(image);

    const download = el('a', 'ci-viewer-btn', 'تنزيل');
    download.href = data;
    download.download = `hamana-${Date.now()}.jpg`;
    const bar = el('div', 'ci-viewer-bar');
    bar.append(download, button('ci-viewer-btn', 'إغلاق', closeViewer));

    viewer.append(bar, stage);
    document.body.appendChild(viewer);
    history.pushState({ ...history.state, modalOpen: 'ci-viewer' }, '');
};

// زر الرجوع يغلق الصورة وحدها وتبقى الدردشة مفتوحة
window.addEventListener('popstate', (event) => {
    if (skipPop) { skipPop = false; event.stopImmediatePropagation(); return; }
    if (viewer) { hideViewer(); event.stopImmediatePropagation(); }
}, true);
window.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeViewer(); });

// الصورة المصغرة داخل الرسالة
const thumb = (data) => {
    if (!isValid(data)) return el('div', 'ci-broken', 'صورة غير صالحة');
    const node = button('ci-thumb', undefined, () => openViewer(data));
    node.setAttribute('aria-label', 'تكبير الصورة');
    const image = el('img');
    image.src = data;
    image.alt = 'صورة';
    node.appendChild(image);
    return node;
};

// ===== إرفاق صورة بحقل الكتابة =====
const composer = () => {
    let data = '';
    let busy = false;
    let token = 0;       // يمنع وصول صورة إلى دردشة أخرى إذا تغيرت أثناء التصغير

    const input = el('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.hidden = true;

    const pick = button('ci-attach', undefined, () => input.click());
    pick.setAttribute('aria-label', 'إرفاق صورة');
    pick.title = 'إرفاق صورة';
    pick.appendChild(icon('ph-image'));

    const preview = el('div', 'ci-preview');
    preview.hidden = true;
    const small = el('img');
    small.alt = '';
    const note = el('span');
    const remove = button('', 'إزالة', () => clear());
    preview.append(small, note, remove);

    const clear = () => {
        token += 1;
        data = '';
        busy = false;
        small.removeAttribute('src');
        preview.hidden = true;
    };

    input.addEventListener('change', async () => {
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        clear();
        const mine = token;
        busy = true;
        preview.hidden = false;
        small.hidden = true;
        note.textContent = 'جارٍ تجهيز الصورة...';
        try {
            const result = await compress(file);
            if (mine !== token) return;
            data = result;
            busy = false;
            small.src = result;
            small.hidden = false;
            note.textContent = 'اضغط «إرسال» لإرسال الصورة';
        } catch (error) {
            if (mine !== token) return;
            clear();
            toast('تعذر تجهيز هذه الصورة. جرّب صورة أخرى');
        }
    });

    return { input, pick, preview, clear, get data() { return data; }, get busy() { return busy; } };
};

// ===== تأكيد حذف داخل النافذة نفسها =====
const confirmBar = (message, onConfirm) => {
    const bar = el('div', 'ci-confirm');
    const text = el('p', '', message);
    const yes = button('ci-yes', 'نعم، احذف', async () => {
        yes.disabled = no.disabled = true;
        const progress = (note) => { text.textContent = note; };
        progress('جارٍ الحذف...');
        try {
            await onConfirm(progress);
            bar.remove();
        } catch (error) {
            console.error('Delete error:', error);
            text.textContent = 'توقف الحذف قبل أن يكتمل. تأكد من الاتصال ثم أعد المحاولة.';
            yes.disabled = no.disabled = false;
            if (!bar.isConnected) toast('لم يكتمل حذف الدردشة. أعد المحاولة');
        }
    });
    const no = button('ci-no', 'إلغاء', () => bar.remove());
    const row = el('div');
    row.append(yes, no);
    bar.append(text, row);
    return bar;
};

window.chatImages = { isValid, compress, thumb, composer, confirmBar, closeViewer };
