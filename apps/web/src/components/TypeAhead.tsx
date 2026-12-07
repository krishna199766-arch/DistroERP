import { KeyboardEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';

interface Props<T> {
  items: T[];
  value: number | null;
  getId: (t: T) => number;
  getLabel: (t: T) => string;
  /** Extra text matched by the search (code, mobile, …). */
  getSearch?: (t: T) => string;
  renderItem?: (t: T) => ReactNode;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onPick: (t: T) => void;
  /** Called after a pick with Enter (or Enter on an already-picked value): move to the next field. */
  onEnter?: () => void;
  inputProps?: Record<string, unknown>;
  listWidth?: number;
}

/** Keyboard type-ahead: type to filter, ↑/↓ to move, Enter to pick, Esc to undo. */
export default function TypeAhead<T>({
  items, value, getId, getLabel, getSearch, renderItem, placeholder, disabled, autoFocus, onPick, onEnter, inputProps, listWidth = 420,
}: Props<T>) {
  const current = items.find((i) => getId(i) === value);
  const currentLabel = current ? getLabel(current) : '';
  const [text, setText] = useState(currentLabel);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => setText(currentLabel), [currentLabel]);

  const matches = useMemo(() => {
    const t = text.trim().toLowerCase();
    if (!t || text === currentLabel) return items.slice(0, 60);
    return items
      .filter((i) => getLabel(i).toLowerCase().includes(t) || (getSearch?.(i) ?? '').toLowerCase().includes(t))
      .slice(0, 60);
  }, [text, items, currentLabel, getLabel, getSearch]);

  const pick = (i: T) => {
    onPick(i);
    setText(getLabel(i));
    setOpen(false);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHi((h) => Math.min(h + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const chosen = open ? matches[hi] : current && text === currentLabel ? null : matches[0];
      if (chosen) pick(chosen);
      if (chosen || current) onEnter?.();
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
      setText(currentLabel);
    }
  };

  useEffect(() => {
    listRef.current?.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
  }, [hi]);

  return (
    <div className="picker">
      <input
        {...inputProps}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onFocus={(e) => e.target.select()}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
      />
      {open && !disabled && (
        <div className="picker-list" ref={listRef} role="listbox" style={{ width: listWidth }}>
          {matches.map((m, i) => (
            <button
              type="button"
              key={getId(m)}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                pick(m);
                onEnter?.();
              }}
            >
              {renderItem ? renderItem(m) : getLabel(m)}
            </button>
          ))}
          {!matches.length && <div className="pad muted">Nothing matches "{text}"</div>}
        </div>
      )}
    </div>
  );
}
