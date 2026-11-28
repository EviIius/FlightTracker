import { useEffect } from 'react';
import { useApp } from '../data/store.ts';

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** Global keyboard shortcuts. Ignored while typing so search input stays usable. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const app = useApp.getState();
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        app.set({ searchOpen: true });
        return;
      }
      if (event.key === 'Escape') {
        if (app.panel) app.set({ panel: null });
        else if (app.selectedId) app.select(null);
        return;
      }
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      switch (event.key) {
        case '/':
          event.preventDefault();
          app.set({ searchOpen: true });
          break;
        case 'g':
        case 'G':
          app.set({ projection: app.projection === 'globe' ? 'mercator' : 'globe' });
          break;
        case 'f':
        case 'F':
          if (app.selectedId) app.set({ follow: !app.follow });
          break;
        case 'l':
        case 'L':
          app.toggleLayer('labels');
          break;
        case '?':
          app.togglePanel('about');
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
