/* Hell oder dunkel, noch bevor die Seite erscheint. Die Wahl gilt nur für dieses Gerät. */
(() => {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  self.thema = {
    get() { try { return localStorage.getItem('thema') || 'hell'; } catch { return 'hell'; } },
    set(v) { try { localStorage.setItem('thema', v); } catch { } this.show(); },
    show() { const v = this.get(), d = v === 'dunkel' || (v === 'auto' && mq.matches); document.documentElement.dataset.thema = d ? 'dunkel' : 'hell'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', d ? '#1b1e25' : '#36457c'); }
  };
  self.thema.show(); mq.addEventListener('change', () => self.thema.show());
})();
