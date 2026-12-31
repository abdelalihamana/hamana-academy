// المِطياف: طبقة فوق الواجهة الحالية، تُحمَّل بعد app.js
const $ = (s, r = document) => r.querySelector(s);
const C = ['#FF6B6B', '#FF9F45', '#FFD23F', '#4CD787', '#36CFE0', '#6B9BFF', '#B088FF'];
const app = $('#app-screen');
const watch = (el, fn) => new MutationObserver(fn).observe(el, { childList: true });
$('meta[name=viewport]').content = 'width=device-width, initial-scale=1';

// الترحيب: صورة الأستاذ
const hero = $('.ui-landing .ui-logo');
hero.src = 'teacher.jpg';
hero.alt = 'أستاذ أكاديمية حمانة';

// الدخول: المنشور، ورابط واحد بدل التبويبين
$('.ui-auth-head .ui-logo').outerHTML = `<svg class="sp-prism" viewBox="0 0 390 140" aria-hidden="true">${C.map((c, i) => `<path d="M163 66L0 ${62 + i * 11}v11z" fill="${c}"/>`).join('')}<path d="M200 10L134 125h132zM163 66l68-6L390 12" fill="none" stroke="#fff" stroke-width="4"/></svg>`;
const sw = Object.assign(document.createElement('button'), { type: 'button', className: 'ui-link sp-switch' });
sw.onclick = () => window.setAuthMode(!window.isRegistering);
$('#auth-screen form').append(sw);
const label = () => sw.textContent = window.isRegistering ? 'لديك حساب؟ ادخل' : 'تلميذ جديد؟ أنشئ حسابًا';
watch($('#auth-title'), label);
label();

// الترويسة: الاسم = الحساب، النقاط = الترتيب
const who = $('.ui-who'), name = $('#display-username');
$('h1', who).firstChild.remove();
const av = Object.assign(document.createElement('span'), { className: 'sp-av' });
watch(name, () => av.textContent = name.textContent.trim().charAt(0));
av.onclick = who.onclick = () => window.openSettings();
const pts = Object.assign(document.createElement('button'), { type: 'button', className: 'sp-pts' });
pts.append($('#progress-text-xp').parentElement);
pts.onclick = () => window.openSheet('ui-rank-sheet');
$('.ui-topbar').prepend(av);
$('.ui-topbar').append(pts, $('.ui-section-head .ui-iconbtn'), $('#student-notif-btn'));
$('#settings-content h3').lastChild.textContent = ' حسابي';

// زر الأستاذ العائم
const chat = $('#student-chat-btn');
chat.className = 'ui-scope sp-fab';
chat.innerHTML = chat.innerHTML.replace('اسأل الأستاذ', 'الأستاذ');
app.append(chat);

// ألوان الوحدات وشريط الطيف
const cats = id => id === 'm4_b5' ? ['past_exams', 'mock_exams'] : id.includes('_s') ? ['terms', 'exams'] : ['lessons', 'exercises'];
const branches = () => (window.currentSections || []).flatMap(p => p.years).find(y => y.id === window.currentUserRecord?.level)?.branches || [];
const ticks = (el, b) => {
    const seen = window.currentUserRecord.clickedLinks || [];
    const keys = cats(b.id).flatMap(c => (b.categories[c] || []).map((_, i) => `${b.id}_${c}_${i}`));
    el.className = 'ui-bar sp';
    el.innerHTML = keys.map(k => `<i class="${seen.includes(k) ? 'on' : ''}"></i>`).join('');
    return `${keys.filter(k => seen.includes(k)).length} من ${keys.length}`;
};
const view = $('#student-program-view');
watch(view, () => {
    if (!window.currentUserRecord) return;
    const list = branches();
    if (app.classList.contains('ui-unit')) {
        const i = list.findIndex(b => b.id === window.studentActiveBranchTab);
        const bar = $(':scope > .ui-bar', view);
        app.style.setProperty('--c', C[i % 7]);
        if (bar && list[i]) ticks(bar, list[i]);
        return;
    }
    const next = $('#ui-continue');
    const title = $('strong', next)?.textContent;
    view.querySelectorAll('.ui-unit-row').forEach((row, i) => {
        row.style.setProperty('--c', C[i % 7]);
        $('.ui-unit-pct', row).textContent = ticks($('.ui-bar', row), list[i]);
        if (list[i].title !== title) return;
        row.classList.add('now');
        const go = Object.assign(document.createElement('span'), { className: 'sp-go', textContent: '▶ ' + $('.ui-continue-lesson', next).textContent });
        go.setAttribute('role', 'button');
        go.onclick = e => { e.stopPropagation(); $('button', next).click(); };
        row.append(go);
    });
});
