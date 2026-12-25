(() => {
  const menu = document.querySelector('.menu-toggle');
  const mobile = document.querySelector('#mobile-menu');
  const closeMenu = () => { menu.setAttribute('aria-expanded', 'false'); mobile.hidden = true; };
  menu.addEventListener('click', () => {
    const opening = menu.getAttribute('aria-expanded') !== 'true';
    menu.setAttribute('aria-expanded', String(opening));
    mobile.hidden = !opening;
  });
  mobile.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !mobile.hidden) { closeMenu(); menu.focus(); }
  });

  function enableFeatureTabs(list) {
    const tabs = [...list.querySelectorAll('.feature')];
    const panels = tabs.map(tab => document.getElementById(tab.hash.slice(1)));
    if (!tabs.length || panels.some(panel => !panel)) return;

    function select(index) {
      tabs.forEach((tab, i) => {
        const selected = i === index;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[i].hidden = !selected;
      });
    }

    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-orientation', 'vertical');
    tabs.forEach((tab, index) => {
      const panel = panels[index];
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.tabIndex = 0;

      tab.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        select(index);
      });
      tab.addEventListener('keydown', event => {
        let next;
        switch (event.key) {
          case 'ArrowDown': case 'ArrowRight': next = (index + 1) % tabs.length; break;
          case 'ArrowUp': case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
          case 'Home': next = 0; break;
          case 'End': next = tabs.length - 1; break;
          case ' ': next = index; break;
          default: return;
        }
        event.preventDefault();
        select(next);
        tabs[next].focus();
      });
    });

    const linkedPanel = () => tabs.findIndex(tab => tab.hash === location.hash);
    select(Math.max(0, linkedPanel()));
    window.addEventListener('hashchange', () => {
      const index = linkedPanel();
      if (index < 0) return;
      select(index);
      panels[index].scrollIntoView();
    });
  }

  function highlightRecommendedDownload() {
    if (typeof navigator === 'undefined') return;
    const ua = String(navigator.userAgent || '');
    const plat = String(navigator.platform || '');
    const os = /Mac/i.test(plat) || /Macintosh|Mac OS X/i.test(ua)
      ? 'mac'
      : /Win/i.test(plat) || /Windows/i.test(ua)
        ? 'win'
        : null;
    if (!os) return;
    const card = document.querySelector(`.dl-card[data-os="${os}"]`);
    if (card) card.classList.add('is-recommended');
  }

  const features = document.querySelector('.feature-list');
  if (features) enableFeatureTabs(features);
  highlightRecommendedDownload();

  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.documentElement.classList.add('js-motion');
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    }), { threshold: 0.08 });
    document.querySelectorAll('.reveal').forEach(element => observer.observe(element));
  }
})();
