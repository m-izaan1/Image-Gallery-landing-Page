/* === Image Gallery - fullscreen & visibility fixes (drop-in replacement) ===
   Overwrites previous Image Gallery.js. Keeps your global names (menu, sidebar, folderBtn, folderInput, gallery, etc.).
*/

const menu = document.getElementById("menu-el");
const sidebar = document.querySelector(".sidebar");
const overlay = document.getElementById("overlay");
const popup = document.getElementById("SelectedImage");

const folderBtn = document.getElementById('folder-size');
const folderInput = document.getElementById('folderInput');
const gallery = document.getElementById('gallery');

const STORAGE_KEY = 'mg_images_v1';

if (folderInput) {
  if ('webkitdirectory' in document.createElement('input')) {
    folderInput.setAttribute('webkitdirectory', '');
    folderInput.setAttribute('directory', '');
    folderInput.setAttribute('mozdirectory', '');
  } else {
    folderInput.removeAttribute('webkitdirectory');
    folderInput.setAttribute('multiple', '');
  }

  const wrapperBtn = document.querySelector('.folder-button');
  function openFolderPicker() { try { folderInput.click(); } catch (e) { console.warn('Folder picker open failed', e); } }
  if (folderBtn) folderBtn.addEventListener('click', openFolderPicker);
  if (wrapperBtn) wrapperBtn.addEventListener('click', openFolderPicker);

  folderInput.addEventListener('change', async (ev) => {
    const files = Array.from(ev.target.files || []);
    if (files.length === 0) { alert('No files chosen.'); return; }

    const imageFiles = files.filter(file => {
      const t = (file.type || '').toLowerCase();
      return t.startsWith('image/') || /\.(jpe?g|png|svg|webp)$/i.test(file.name);
    });

    if (imageFiles.length === 0) { alert('No image files found in the selection.'); folderInput.value = ''; return; }

    try {
      const dataArray = await Promise.all(imageFiles.map(f => fileToDataURL(f).then(d => ({ src: d, name: f.name, caption: f.name }))));
      try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(dataArray)); }
      catch (e) { console.warn('Could not save to sessionStorage (size?)', e); }

      const mgGrid = document.querySelector('.mg-gallery-grid');
      if (mgGrid) populateGalleryFromDataArray(dataArray);
      else console.log('Images saved to sessionStorage. Open the gallery page to view them.');
    } catch (err) {
      console.error('Error reading files:', err);
      alert('Failed to read files.');
    } finally {
      folderInput.value = '';
    }
  });
}

function fileToDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

function populateGalleryFromDataArray(dataArray) {
  const grid = document.querySelector('.mg-gallery-grid');
  if (!grid) return;
  grid.innerHTML = '';
  dataArray.forEach(it => {
    const figure = document.createElement('figure');
    figure.className = 'mg-item';
    const img = document.createElement('img');
    img.src = it.src;
    img.alt = it.name || '';
    const cap = document.createElement('figcaption');
    cap.textContent = it.caption || '';
    figure.appendChild(img);
    figure.appendChild(cap);
    grid.appendChild(figure);
  });
  initMgallery();
}

document.addEventListener('DOMContentLoaded', () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) {
        populateGalleryFromDataArray(arr);
        return;
      }
    }
  } catch (e) { console.warn('session parse failed', e); }
  initMgallery();
});

/* ---------- core gallery init with robust fullscreen handling ---------- */
let __mg_state = null;

function ensureSpinnerExists(lb) {
  if (!lb) return null;
  let spinner = lb.querySelector('.mg-lb-spinner');
  if (!spinner) {
    spinner = document.createElement('div');
    spinner.className = 'mg-lb-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    spinner.innerHTML = '<div class="mg-lb-spinner-circle" aria-hidden="true"></div>';
    const stage = lb.querySelector('.mg-lb-stage');
    if (stage) stage.appendChild(spinner);
    else lb.appendChild(spinner);
  }
  return spinner;
}
function showSpinner(s){ if(s) s.style.display='flex'; }
function hideSpinner(s){ if(s) s.style.display='none'; }

function initMgallery() {
  // cleanup
  if (__mg_state) {
    try {
      const s = __mg_state;
      if (s.items) {
        s.items.forEach((it, idx) => {
          it.removeEventListener('click', s.itemClickFns[idx]);
          it.removeEventListener('keydown', s.itemKeyFns[idx]);
        });
      }
      if (s.closeBtn && s.closeFn) s.closeBtn.removeEventListener('click', s.closeFn);
      if (s.prevBtn && s.prevFn) s.prevBtn.removeEventListener('click', s.prevFn);
      if (s.nextBtn && s.nextFn) s.nextBtn.removeEventListener('click', s.nextFn);
      if (s.documentKeydown) document.removeEventListener('keydown', s.documentKeydown);
      if (s.lbClick) s.lb.removeEventListener('click', s.lbClick);
      if (s.stage && s.stageTouchStart) s.stage.removeEventListener('touchstart', s.stageTouchStart);
      if (s.stage && s.stageTouchEnd) s.stage.removeEventListener('touchend', s.stageTouchEnd);
      if (s.lbImg && s.dragPrevent) s.lbImg.removeEventListener('dragstart', s.dragPrevent);
      if (s.fullscreenChange) document.removeEventListener('fullscreenchange', s.fullscreenChange);
    } catch (e) {}
    __mg_state = null;
  }

  const gallerySelector = '.mg-gallery-grid';
  const itemSelector = '.mg-item';
  const lb = document.querySelector('.mg-lightbox');
  const lbImg = lb?.querySelector('.mg-lb-image');
  const lbCaption = lb?.querySelector('.mg-lb-caption');
  const closeBtn = lb?.querySelector('.mg-lb-close');
  const prevBtn = lb?.querySelector('.mg-lb-prev');
  const nextBtn = lb?.querySelector('.mg-lb-next');
  const stage = lb?.querySelector('.mg-lb-stage');

  if (!document.querySelector(gallerySelector) || !lb || !lbImg) return;

  const spinner = ensureSpinnerExists(lb);
  hideSpinner(spinner);

  const items = Array.from(document.querySelectorAll(`${gallerySelector} ${itemSelector}`));
  const images = items.map(it => {
    const img = it.querySelector('img');
    return { el: it, imgEl: img, src: img?.getAttribute('src'), alt: img?.getAttribute('alt') || '', caption: (it.querySelector('figcaption')?.textContent || '') };
  }).filter(x => x.src);

  let currentIndex = -1;
  let animTimeout = null;
  let lastTouchX = null;

  function preload(i) { if (i<0||i>=images.length) return; const p=new Image(); p.src=images[i].src; }

  function tmpLoadImage(index, direction) {
    return new Promise((resolve) => {
      const data = images[index];
      if (!data) { resolve(false); return; }

      showSpinner(spinner);
      lbImg.classList.remove('mg-visible');
      lbImg.className = 'mg-lb-image';
      if (direction==='left') lbImg.classList.add('mg-enter-from-left');
      if (direction==='right') lbImg.classList.add('mg-enter-from-right');

      const tmp = new Image();
      tmp.onload = () => {
        lbImg.src = tmp.src;
        lbImg.alt = data.alt || '';
        lbCaption.textContent = data.caption || '';
        // Force a small reflow then reveal. This helps when fullscreen modifies layout.
        requestAnimationFrame(() => {
          // ensure we give browser a tick to apply fullscreen if it's happening
          setTimeout(() => {
            hideSpinner(spinner);
            // ensure image will scale correctly (see CSS changes below)
            // remove/add visible class to force repaint where necessary
            lbImg.classList.remove('mg-visible');
            // force reflow:
            // eslint-disable-next-line no-unused-expressions
            lbImg.offsetWidth;
            lbImg.classList.add('mg-visible');
            preload(index-1);
            preload(index+1);
            resolve(true);
          }, 60);
        });
      };
      tmp.onerror = () => {
        hideSpinner(spinner);
        lbImg.src = '';
        lbCaption.textContent = data.caption || '';
        resolve(false);
      };
      tmp.src = data.src;
    });
  }

  async function openLightbox(index) {
    if (index<0 || index>=images.length) return;
    currentIndex = index;
    document.documentElement.classList.add('mg-lb-open');
    lb.setAttribute('aria-hidden','false');

    await tmpLoadImage(index, null);

    // Request fullscreen on the *lightbox container* (lb) for better consistency.
    try {
      const fsTarget = lb; // use lb to include overlay & controls
      if (fsTarget && fsTarget.requestFullscreen && !document.fullscreenElement) {
        await fsTarget.requestFullscreen().catch(()=>{});
      }
    } catch(e){}

    // After fullscreenchange fires, the handler will ensure caption visibility and repaint
    stage?.focus();
  }

  async function transitionTo(newIndex, dir) {
    if (newIndex === currentIndex) return;
    lbImg.classList.remove('mg-visible');
    clearTimeout(animTimeout);
    animTimeout = setTimeout(async () => {
      await tmpLoadImage(newIndex, dir);
      currentIndex = newIndex;
    }, 100);
  }

  function showNext(){ if (currentIndex<0) return; const nxt=(currentIndex+1)%images.length; transitionTo(nxt,'right'); }
  function showPrev(){ if (currentIndex<0) return; const prev=(currentIndex-1+images.length)%images.length; transitionTo(prev,'left'); }

  function closeLightbox() {
    lb.setAttribute('aria-hidden','true');
    document.documentElement.classList.remove('mg-lb-open');
    lbImg.className='mg-lb-image';
    lbImg.src='';
    if (lbCaption) lbCaption.textContent='';
    currentIndex=-1;
    hideSpinner(spinner);
    try { if (document.fullscreenElement) document.exitFullscreen().catch(()=>{}); } catch(e){}
  }

  const itemClickFns = [], itemKeyFns = [];
  items.forEach((it, idx) => {
    const onClick = (e) => { e.preventDefault(); openLightbox(idx); };
    const onKey = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openLightbox(idx); } };
    it.addEventListener('click', onClick);
    it.setAttribute('tabindex','0');
    it.addEventListener('keydown', onKey);
    itemClickFns.push(onClick); itemKeyFns.push(onKey);
  });

  if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
  if (prevBtn) prevBtn.addEventListener('click', showPrev);
  if (nextBtn) nextBtn.addEventListener('click', showNext);

  const documentKeydown = (e) => {
    if (lb.getAttribute('aria-hidden') === 'true') return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowRight') showNext();
    if (e.key === 'ArrowLeft') showPrev();
  };
  document.addEventListener('keydown', documentKeydown);

  const lbClick = (e) => { if (e.target === lb || e.target === stage) closeLightbox(); };
  lb.addEventListener('click', lbClick);

  const stageTouchStart = (e) => { lastTouchX = e.touches[0].clientX; };
  const stageTouchEnd = (e) => {
    if (lastTouchX == null) return;
    const dx = (e.changedTouches[0].clientX - lastTouchX);
    if (Math.abs(dx) > 35) { if (dx < 0) showNext(); else showPrev(); }
    lastTouchX = null;
  };
  if (stage) { stage.addEventListener('touchstart', stageTouchStart, {passive:true}); stage.addEventListener('touchend', stageTouchEnd); }

  const dragPrevent = (e) => e.preventDefault();
  lbImg.addEventListener('dragstart', dragPrevent);

  // fullscreenchange handler: hide caption and force repaint on enter; restore on exit
  const fullscreenChange = () => {
    const fsEl = document.fullscreenElement;
    // if lb is fullscreen (or stage inside lb), hide caption and force image repaint
    if (fsEl && lb && (fsEl === lb || lb.contains(fsEl))) {
      if (lbCaption) {
        lbCaption.style.display = 'none';
      }
      // force repaint of image so it scales properly in fullscreen
      lbImg.classList.remove('mg-visible');
      // force reflow then show
      // eslint-disable-next-line no-unused-expressions
      lbImg.offsetWidth;
      lbImg.classList.add('mg-visible');
    } else {
      // exited fullscreen -> show caption again
      if (lbCaption) {
        lbCaption.style.display = '';
      }
      // also ensure image visible
      lbImg.classList.add('mg-visible');
    }
  };
  document.addEventListener('fullscreenchange', fullscreenChange);

  __mg_state = {
    lb, lbImg, lbCaption, closeBtn, prevBtn, nextBtn, stage,
    items, itemClickFns, itemKeyFns,
    closeFn: closeLightbox, prevFn: showPrev, nextFn: showNext,
    documentKeydown, lbClick, stageTouchStart, stageTouchEnd, dragPrevent, fullscreenChange
  };
}

/* sidebar helpers (unchanged) */
/* Sidebar show/hide helpers (replace any existing versions) */

// Show sidebar and overlay; keep names exactly the same as your other code expects
function showsidebar() {
  try {
    if (!sidebar) return;
    // mark sidebar visible
    sidebar.style.display = 'flex';
    // ensure CSS class for animation
    sidebar.classList.add('open');

    // show overlay
    const ov = document.getElementById('overlay');
    if (ov) {
      ov.classList.add('visible');
      ov.setAttribute('aria-hidden', 'false');
    }

    // prevent body scrolling while sidebar open
    document.documentElement.classList.add('no-scroll'); // optional
    document.body.classList.add('sidebar-open');

    // move focus into sidebar for accessibility
    const firstFocus = sidebar.querySelector('a, button, [tabindex]');
    if (firstFocus) firstFocus.focus();
  } catch (e) {
    console.warn('showsidebar error', e);
  }
}

function Closesidebar() {
  try {
    if (!sidebar) return;
    // hide sidebar
    sidebar.classList.remove('open');
    // give CSS a moment for animation then hide
    setTimeout(() => { sidebar.style.display = 'none'; }, 220);

    // hide overlay
    const ov = document.getElementById('overlay');
    if (ov) {
      ov.classList.remove('visible');
      ov.setAttribute('aria-hidden', 'true');
    }

    // restore scrolling
    document.documentElement.classList.remove('no-scroll');
    document.body.classList.remove('sidebar-open');

    // return focus to menu button
    const menuBtn = document.getElementById('menu-el');
    if (menuBtn) menuBtn.focus();
  } catch (e) {
    console.warn('Closesidebar error', e);
  }
}

// Alias to match HTML onclick attribute (your overlay used closeSidebar())
function closeSidebar() { return Closesidebar(); }
