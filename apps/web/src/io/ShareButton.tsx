import { useState } from 'react';
import { api } from '../api';

interface Share { to: string; mobile: string | null; email: string | null; consent: boolean; subject: string; text: string }

/**
 * "Send…": the message for a bill, receipt or payment reminder from the company's template (Settings → Messages),
 * editable, then sent from this computer through WhatsApp (web or app), the e-mail program, or copied for SMS.
 */
export default function ShareButton({ type, id, label = 'Send…' }: { type: 'SALE' | 'RECEIPT' | 'REMINDER'; id: number; label?: string }) {
  const [s, setS] = useState<Share | null>(null);
  const [text, setText] = useState('');
  const [mobile, setMobile] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const open = async () => {
    setError('');
    try {
      const r = await api<Share>(`/io/share/${type}/${id}`);
      setS(r);
      setText(r.text);
      setMobile(r.mobile ?? '');
      setCopied(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const digits = mobile.replace(/\D/g, '').slice(-10);

  return (
    <>
      <button onClick={open} title="WhatsApp, e-mail or SMS">{label}</button>
      {error && <span className="bad-text small"> {error}</span>}
      {s && (
        <div className="modal-back" onMouseDown={() => setS(null)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={`Send to ${s.to}`} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape') setS(null); }}>
            <h3>Send to {s.to}</h3>
            {!s.consent && <p className="warn-text small">This party has not agreed to receive messages (party master → SMS consent).</p>}
            <label className="field"><span className="flabel">Mobile</span><input value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="10-digit mobile" inputMode="tel" /></label>
            <label className="field"><span className="flabel">Message</span><textarea rows={6} style={{ width: '100%' }} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
            <div className="toolbar">
              <button onClick={() => setS(null)}>Close</button>
              <span className="grow" />
              <button onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); }}>{copied ? 'Copied ✓' : 'Copy text'}</button>
              {s.email && <a className="button" href={`mailto:${s.email}?subject=${encodeURIComponent(s.subject)}&body=${encodeURIComponent(text)}`}>E-mail</a>}
              <a className="button primary" target="_blank" rel="noreferrer" href={`https://wa.me/${digits.length === 10 ? `91${digits}` : ''}?text=${encodeURIComponent(text)}`}>WhatsApp</a>
            </div>
            <p className="muted small">Opens WhatsApp / your e-mail program with the message filled in; you send it from there. For a bill, attach the PDF from Print → Save as PDF.</p>
          </div>
        </div>
      )}
    </>
  );
}
