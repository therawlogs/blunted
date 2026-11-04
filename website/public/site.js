(() => {
  const menu = document.querySelector('.menu-toggle');
  const mobile = document.querySelector('#mobile-menu');
  const closeMenu = () => { menu.setAttribute('aria-expanded', 'false'); mobile.hidden = true; };
  menu.addEventListener('click', () => { const opening = menu.getAttribute('aria-expanded') !== 'true'; menu.setAttribute('aria-expanded', String(opening)); mobile.hidden = !opening; });
  mobile.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !mobile.hidden) { closeMenu(); menu.focus(); } });
  const items = {
    write: ['01 / THE FIRST DRAFT', 'A PLACE TO BEGIN', 'Begin anywhere.', 'A quiet writing space lets your thoughts arrive in their own time. Start rough, follow the thread, and find out what you mean.', 'A thought becomes a sentence.', '01 — 03'],
    review: ['02 / THE SECOND LOOK', 'A LITTLE PERSPECTIVE', 'A choice, not a command.', 'Explore optional spelling, grammar, clarity and structure suggestions. Preview each change and decide what belongs in your work.', 'Original → Proposed → Your call.', '02 — 03'],
    keep: ['03 / THE WORK AROUND THE WORK', 'SPACE TO RETURN TO', 'Keep the possibilities.', 'Private notes and saved cuts give the thoughts around your draft a place to live, ready for you when you need them.', 'Notes, cuts, and ideas worth keeping.', '03 — 03']
  };
  const tabs = [...document.querySelectorAll('.feature')];
  function select(tab, focus = false) {
    const data = items[tab.dataset.feature];
    tabs.forEach(item => { const selected = item === tab; item.classList.toggle('active', selected); item.setAttribute('aria-selected', String(selected)); item.tabIndex = selected ? 0 : -1; });
    document.querySelector('#feature-panel').setAttribute('aria-labelledby', tab.id);
    ['panel-kicker','panel-label','panel-title','panel-copy','panel-count'].forEach((id, i) => { document.getElementById(id).textContent = data[[0,1,2,3,5][i]]; });
    document.querySelector('#panel-visual span').textContent = data[4];
    if (focus) tab.focus();
  }
  tabs.forEach((tab, index) => { tab.addEventListener('click', () => select(tab)); tab.addEventListener('keydown', event => { let next; if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % tabs.length; if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length; if (event.key === 'Home') next = 0; if (event.key === 'End') next = tabs.length - 1; if (next !== undefined) { event.preventDefault(); select(tabs[next], true); } }); });
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) { document.documentElement.classList.add('js-motion'); const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('visible'); observer.unobserve(entry.target); } }), { threshold: .08 }); document.querySelectorAll('.reveal').forEach(element => observer.observe(element)); }
})();
