import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';

export interface PickProduct {
  id: number;
  code: string;
  name: string;
  hsnCode: string | null;
  uom: string;
  mrp: string;
  saleRate: string;
  costRate: string;
  shelfLifeDays: number;
  taxCode: { id: number; name: string; igst: string; cess: string } | null;
}

interface Props {
  products: PickProduct[];
  value: number | null;
  disabled?: boolean;
  onPick: (p: PickProduct) => void;
  onEnter?: () => void;
  inputProps?: Record<string, unknown>;
}

/** Type-ahead product search: type part of the name or code, ↑/↓ to choose, Enter to pick. */
export default function ProductPicker({ products, value, disabled, onPick, onEnter, inputProps }: Props) {
  const current = products.find((p) => p.id === value);
  const [text, setText] = useState(current?.name ?? '');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => setText(current?.name ?? ''), [current?.name]);

  const matches = useMemo(() => {
    const t = text.trim().toLowerCase();
    if (!t || (current && current.name === text)) return products.slice(0, 50);
    return products.filter((p) => p.name.toLowerCase().includes(t) || p.code.toLowerCase().startsWith(t)).slice(0, 50);
  }, [text, products, current]);

  const pick = (p: PickProduct) => {
    onPick(p);
    setText(p.name);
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
      const chosen = open ? matches[hi] : current && current.name === text ? null : matches[0];
      if (chosen) pick(chosen);
      // Move on immediately so fast typing / barcode scanners land in the next cell.
      if (chosen || current) onEnter?.();
    } else if (e.key === 'Escape') {
      setOpen(false);
      setText(current?.name ?? '');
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
        placeholder="Type product name or code"
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onFocus={(e) => e.target.select()}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
        aria-autocomplete="list"
        aria-expanded={open}
      />
      {open && !disabled && (
        <div className="picker-list" ref={listRef} role="listbox">
          {matches.map((p, i) => (
            <button
              type="button"
              key={p.id}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(p)}
            >
              <span>{p.name}</span>
              <span className="muted small">{p.code} · MRP {Number(p.mrp).toFixed(2)} · {p.taxCode?.name ?? 'no GST'}</span>
            </button>
          ))}
          {!matches.length && <div className="pad muted">No product matches "{text}"</div>}
        </div>
      )}
    </div>
  );
}
