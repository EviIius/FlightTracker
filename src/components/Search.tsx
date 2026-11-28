import { Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { search, type SearchResult } from '../domain/search.ts';
import type { ReferenceData } from '../data/reference.ts';
import { useApp } from '../data/store.ts';
import { traffic } from '../data/traffic.ts';
import { mapControl } from '../map/mapControl.ts';

const KIND_LABEL: Record<SearchResult['kind'], string> = { flight: 'Aircraft', airport: 'Airports', airline: 'Airlines' };

export function Search({ reference }: { reference: ReferenceData | null }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const open = useApp((s) => s.searchOpen);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Results are computed against the picture as it is when you type; a list that
  // reshuffles under the cursor every second would be unusable.
  const results = useMemo(() => (query.trim().length >= 2 ? search(query, reference, traffic) : []), [query, reference]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const close = () => {
    useApp.getState().set({ searchOpen: false });
    setQuery('');
    inputRef.current?.blur();
  };

  const choose = (result: SearchResult) => {
    const app = useApp.getState();
    if (result.kind === 'flight') {
      app.select(result.id);
      const i = traffic.get(result.id);
      if (i >= 0) mapControl.flyTo(traffic.dispLon[i], traffic.dispLat[i], Math.max(useApp.getState().zoom, 6));
    } else if (result.kind === 'airport') {
      mapControl.flyTo(result.airport.lon, result.airport.lat, 9.5);
      app.toast(`${result.airport.name}`, 'info');
    } else {
      app.setFilters({ airline: result.icao });
      app.toast(`Showing ${result.name} only. Clear it in the view filters.`, 'info');
    }
    close();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (event.key === 'Enter' && results[active]) {
      event.preventDefault();
      choose(results[active]);
    } else if (event.key === 'Escape') {
      close();
    }
  };

  const showList = open && query.trim().length >= 2;

  return (
    <div className={`search ${open ? 'is-open' : ''}`}>
      <SearchIcon className="search-icon" aria-hidden size={16} />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        aria-label="Search flights, airports and airlines"
        placeholder="Search a flight, airport or airline"
        value={query}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onFocus={() => useApp.getState().set({ searchOpen: true })}
        onBlur={() => setTimeout(() => useApp.getState().set({ searchOpen: false }), 150)}
        onKeyDown={onKeyDown}
      />
      {query ? (
        <button
          className="search-clear"
          type="button"
          aria-label="Clear search"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery('');
            setActive(0);
          }}
        >
          <X size={14} />
        </button>
      ) : (
        <kbd className="search-hint" aria-hidden>
          /
        </kbd>
      )}
      {showList && (
        <ul className="search-results" id={listId} role="listbox" aria-label="Search results">
          {results.length === 0 && (
            <li className="search-empty" role="presentation">
              Nothing matches “{query.trim()}”. Try a callsign like UAL1, a flight number like BA117, or an airport code.
            </li>
          )}
          {results.map((result, index) => {
            const heading = index === 0 || results[index - 1].kind !== result.kind ? KIND_LABEL[result.kind] : null;
            return (
              <li key={`${result.kind}-${result.code}-${index}`} role="presentation">
                {heading && <div className="search-group">{heading}</div>}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={`search-result ${index === active ? 'is-active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(result)}
                >
                  <span className="search-code">{result.code}</span>
                  <span className="search-name">{result.name}</span>
                  {result.meta && <span className="search-meta">{result.meta}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
