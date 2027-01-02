// الصور في الدردشة: تصغير قبل الإرسال، معاينة، تكبير، وتأكيد الحذف
// تُحفظ الصورة داخل رسالة Firestore نفسها (بعد ضغطها) فلا حاجة إلى خدمة تخزين مدفوعة
const MAX_DATA = 400000;                 // أقصى طول للصورة الثابتة (يطابق قواعد Firestore)
const MAX_GIF = 900000;                  // أقصى طول لصورة GIF المتحركة (يطابق القواعد)
const MAX_FILE = 60 * 1024 * 1024;       // أكبر ملف نقبله من الجهاز قبل التصغير
const SAFE_IMAGE = /^data:image\/(jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

// أدوات لصيغ لا يفتحها المتصفح وحده، تُحمَّل عند الحاجة فقط (مع بصمة تمنع تغيير محتواها)
const CDN = 'https://cdn.jsdelivr.net/npm/';
const LIBS = {
    heic: ['heic-to@1.6.7/dist/iife/heic-to.js', 'sha384-f0j56i/85T2+bZ9Y5sSaw7lvxHImEr3LuncAm2tNkfvJdhfcNBPj7ES//QWvXCYC'],
    pako: ['pako@1.0.11/dist/pako_inflate.min.js', 'sha384-eVEAceNXm4nXk77ToJFE5Yyd50iOqdwXwefI35sH/rqeSTw99+DhTt4CzWZU+xBz'],
    utif: ['utif2@4.1.0/UTIF.js', 'sha384-3OkDLvanKP4HEK1kZmzFAw1sP4497oBXn/T0TdPKCWFbsKvPh5VZ1vQciyrv/EXb']
};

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
const isValid = (data) => typeof data === 'string' && data.length <= MAX_GIF && SAFE_IMAGE.test(data)
    && (data.startsWith('data:image/gif') || data.length <= MAX_DATA);

const load = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    image.src = url;
});

const scripts = new Map();
const script = ([path, integrity]) => {
    if (!scripts.has(path)) {
        scripts.set(path, new Promise((resolve, reject) => {
            const node = document.createElement('script');
            node.src = CDN + path;
            node.integrity = integrity;
            node.crossOrigin = 'anonymous';
            node.onload = resolve;
            node.onerror = () => { node.remove(); scripts.delete(path); reject(new Error('library')); };
            document.head.appendChild(node);
        }));
    }
    return scripts.get(path);
};

// صور TIFF (من الماسح الضوئي غالباً)
const decodeTiff = async (file) => {
    await script(LIBS.pako);
    await script(LIBS.utif);
    const buffer = await file.arrayBuffer();
    const pages = window.UTIF.decode(buffer);
    const width = (page) => page.t256?.[0] || 0;
    const page = pages.reduce((best, next) => (width(next) > width(best) ? next : best), pages[0]);
    if (!page || !width(page) || width(page) * (page.t257?.[0] || 0) > 60e6) throw new Error('decode');
    window.UTIF.decodeImage(buffer, page, pages);
    const pixels = window.UTIF.toRGBA8(page);
    const canvas = document.createElement('canvas');
    canvas.width = page.width;
    canvas.height = page.height;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, page.width * page.height * 4), page.width, page.height), 0, 0);
    return canvas;
};

// نجرّب المتصفح أولاً، ثم أدوات HEIC و TIFF
const decode = async (file, head) => {
    try {
        return await load(file);
    } catch (error) {
        if (head.slice(4, 8) === 'ftyp' && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(head.slice(8, 12))) {
            await script(LIBS.heic);
            return load(await window.HeicTo({ blob: file, type: 'image/jpeg', quality: .92 }));
        }
        if (head.startsWith('II*\u0000') || head.startsWith('MM\u0000*')) return decodeTiff(file);
        throw error;
    }
};

const toJpeg = (image, vector) => {
    // بعض صور SVG بلا أبعاد، فنعطيها مقاساً
    let width = image.naturalWidth || image.width || 1024;
    let height = image.naturalHeight || image.height || 1024;
    // الرسوم المتجهة تُكبَّر دون أن تفقد وضوحها
    if (vector) {
        const grow = 1600 / Math.max(width, height);
        width *= grow;
        height *= grow;
    }
    const canvas = document.createElement('canvas');
    // نبدأ بأوضح نسخة ثم نصغّر حتى تدخل في الحد
    for (const [side, quality] of [[1600, .75], [1280, .7], [1024, .65], [800, .6], [640, .55], [480, .5]]) {
        const scale = Math.min(1, side / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';      // خلفية بيضاء للصور الشفافة
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', quality);
        if (isValid(data)) return data;
    }
    throw new Error('size');
};

const dataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

// أكثر من إطار واحد = صورة متحركة
const isAnimated = async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let frames = 0;
    for (let i = 0; i < bytes.length - 2 && frames < 2; i++) {
        if (bytes[i] === 0x21 && bytes[i + 1] === 0xF9 && bytes[i + 2] === 4) frames++;
    }
    return frames > 1;
};

// تجهيز أي صورة: still تعني أن الصورة المتحركة كبيرة فصارت ثابتة
const prepare = async (file) => {
    if (file.size > MAX_FILE) throw new Error('size');
    const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
    const image = await decode(file, head);
    const gif = head.startsWith('GIF8');
    // GIF الصغيرة تُرسل كما هي حتى تبقى متحركة
    if (gif && file.size * 4 / 3 < MAX_GIF && image.naturalWidth <= 2000 && image.naturalHeight <= 2000) {
        const data = await dataUrl(new Blob([file], { type: 'image/gif' }));
        if (isValid(data)) return { data, still: false };
    }
    return { data: toJpeg(image, file.type === 'image/svg+xml'), still: gif && await isAnimated(file) };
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
    download.download = `hamana-${Date.now()}.${data.startsWith('data:image/gif') ? 'gif' : 'jpg'}`;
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
    input.accept = 'image/*,.heic,.heif,.tif,.tiff';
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
            const result = await prepare(file);
            if (mine !== token) return;
            data = result.data;
            busy = false;
            small.src = data;
            small.hidden = false;
            note.textContent = result.still ? 'الصورة المتحركة كبيرة، ستُرسل ثابتة' : 'اضغط «إرسال» لإرسال الصورة';
        } catch (error) {
            console.error('Image error:', error);
            if (mine !== token) return;
            clear();
            toast(error?.message === 'library' ? 'تعذر تحميل أداة تحويل هذه الصيغة. تأكد من الاتصال' : 'تعذر تجهيز هذه الصورة. جرّب صورة أخرى');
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

window.chatImages = { isValid, prepare, thumb, composer, confirmBar, closeViewer };
