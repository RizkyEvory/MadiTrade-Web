import { el, clear } from '../util/dom.js';
import { icon } from './icons.js';
import { APP_NAME } from '../constants.js';

export function toast(message, kind = 'info', ms = 3600) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = el('div', { class: `toast ${kind}`, text: String(message) });
  root.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 180);
  }, ms);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) clear(root);
}

export function openModal({ title, bodyNodes, footerNodes, onClose }) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  clear(root);
  const dismiss = () => {
    closeModal();
    if (onClose) onClose();
  };
  const backdrop = el('div', {
    class: 'modal-backdrop',
    onClick: (e) => { if (e.target === backdrop) dismiss(); },
  }, [
    el('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { class: 'modal-head' }, [
        el('h3', { text: title, style: { fontSize: '15px', fontWeight: '600' } }),
        el('button', { class: 'btn btn-icon btn-ghost', 'aria-label': 'Tutup', onClick: dismiss }, icon('x', 16)),
      ]),
      el('div', { class: 'modal-body' }, bodyNodes),
      footerNodes ? el('div', { class: 'modal-foot' }, footerNodes) : null,
    ]),
  ]);
  root.appendChild(backdrop);
}

export function showDisclaimerModal(onAccept) {
  openModal({
    title: `${APP_NAME} — Pemberitahuan Risiko & Penggunaan Pribadi`,
    bodyNodes: [
      el('p', { text: 'MadiTrade adalah terminal analisa dan edukasi pasar. Aplikasi ini tidak memberikan nasihat keuangan, tidak memiliki fitur eksekusi order, dan tidak terhubung untuk membuka, mengubah, atau menutup posisi broker.' }),
      el('ul', { class: 'sig-reasons', style: { fontSize: '12.5px', gap: '6px' } }, [
        el('li', { text: 'Trading forex, CFD, komoditas, indeks, dan kripto dengan leverage berisiko sangat tinggi dan dapat mengakibatkan kerugian melebihi modal.' }),
        el('li', { text: 'Skor sinyal adalah daftar periksa berbasis aturan teknikal, bukan probabilitas dan bukan jaminan hasil. Semua strategi dapat mengalami kerugian.' }),
        el('li', { text: 'Selalu uji ide dan parameter Anda di akun demo terlebih dahulu.' }),
        el('li', { text: 'Lisensi data: Twelve Data Basic dan Finnhub gratis hanya untuk penggunaan pribadi/evaluasi. Feed kalender Forex Factory bersifat tidak resmi.' }),
        el('li', { text: 'Seluruh kunci API dan token MT5 disimpan hanya di browser Anda dan tidak pernah dikirim ke server situs.' }),
      ]),
    ],
    footerNodes: [
      el('button', {
        class: 'btn btn-primary',
        text: 'Saya Memahami — Lanjutkan',
        onClick: () => {
          closeModal();
          if (onAccept) onAccept();
        },
      }),
    ],
  });
}

export function openTextPrompt(title, placeholder, onSubmit) {
  const input = el('input', { class: 'input', type: 'text', placeholder });
  openModal({
    title,
    bodyNodes: [input],
    footerNodes: [
      el('button', { class: 'btn', text: 'Batal', onClick: closeModal }),
      el('button', {
        class: 'btn btn-primary',
        text: 'Tambahkan',
        onClick: () => {
          const val = input.value.trim();
          closeModal();
          onSubmit(val);
        },
      }),
    ],
  });
  setTimeout(() => input.focus(), 40);
}

export function openCommandPalette({ instruments, onSelectSymbol, onSelectTf, onSelectMode, onNavigate, onAction }) {
  const input = el('input', { class: 'input', type: 'text', placeholder: 'Ketik simbol, interval (M5/H1), mode, atau halaman…' });
  const list = el('div', { class: 'stack', style: { gap: '2px', maxHeight: '340px', overflowY: 'auto' } });

  const items = [
    ...instruments.map((ins) => ({
      label: `${ins.label}`,
      sub: `Simbol · ${ins.assetClass.toUpperCase()}`,
      run: () => onSelectSymbol(ins.symbol),
    })),
    ...['M1', 'M3', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'].map((tf) => ({
      label: `Interval ${tf}`,
      sub: 'Ubah timeframe chart aktif',
      run: () => onSelectTf(tf),
    })),
    { label: 'Mode Scalping', sub: 'Mode analisa', run: () => onSelectMode('scalping') },
    { label: 'Mode Intraday', sub: 'Mode analisa', run: () => onSelectMode('intraday') },
    { label: 'Mode Swing', sub: 'Mode analisa', run: () => onSelectMode('swing') },
    { label: 'Buka Terminal', sub: 'Halaman', run: () => onNavigate('terminal') },
    { label: 'Buka Strategi & Pembuat JSON', sub: 'Halaman', run: () => onNavigate('strategies') },
    { label: 'Buka Backtest, Optimasi & Replay', sub: 'Halaman', run: () => onNavigate('backtest') },
    { label: 'Buka Berita, Kalender & Makro', sub: 'Halaman', run: () => onNavigate('news') },
    { label: 'Buka Jurnal & Kalkulator Risiko', sub: 'Halaman', run: () => onNavigate('journal') },
    { label: 'Buka Pengaturan & Kunci API', sub: 'Halaman', run: () => onNavigate('settings') },
    { label: 'Buka Tentang & Pintasan', sub: 'Halaman', run: () => onNavigate('about') },
    { label: 'Toggle Mode Demo (Simulasi)', sub: 'Aksi', run: () => onAction('toggleDemo') },
  ];

  const renderList = () => {
    clear(list);
    const q = input.value.trim().toLowerCase();
    const filtered = items.filter((it) => !q || it.label.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q)).slice(0, 24);
    if (!filtered.length) {
      list.appendChild(el('div', { class: 'state-box', text: 'Tidak ada hasil yang cocok.' }));
      return;
    }
    filtered.forEach((it, idx) => {
      list.appendChild(el('button', {
        class: `cmd-item ${idx === 0 ? 'active' : ''}`,
        onClick: () => { closeModal(); it.run(); },
      }, [
        el('span', { text: it.label }),
        el('span', { class: 'muted', style: { fontSize: '11px' }, text: it.sub }),
      ]));
    });
  };

  input.addEventListener('input', renderList);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter') {
      const first = list.querySelector('.cmd-item');
      if (first) first.click();
    }
  });
  renderList();

  openModal({
    title: 'Palet Perintah (Ctrl/Cmd + K)',
    bodyNodes: [input, list],
  });
  setTimeout(() => input.focus(), 30);
}
