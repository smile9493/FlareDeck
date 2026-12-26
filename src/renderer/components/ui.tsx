import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Icon } from './Icon';
import { copyText, errText } from '../utils';
import { statusTone } from '../utils';

export type ToastKind = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; kind: ToastKind }
interface ToastCtx { toast: (message: string, kind?: ToastKind) => void }

const ToastContext = createContext<ToastCtx>({ toast: () => undefined });
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const toast = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 10000);
    setItems((prev) => [...prev.slice(-4), { id, message, kind }]);
    window.setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), kind === 'error' ? 7000 : 4000);
  }, []);
  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="toast-stack" role="status">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <Icon name={item.kind === 'error' ? 'alert' : item.kind === 'success' ? 'check' : 'alert'} size={16} />
            <span>{item.message}</span>
            <button className="icon-btn ghost" onClick={() => setItems((prev) => prev.filter((i) => i.id !== item.id))} aria-label="关闭">
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, wide, xwide }: {
  title: string; subtitle?: string; onClose: () => void; children: React.ReactNode;
  footer?: React.ReactNode; wide?: boolean; xwide?: boolean;
}) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${xwide ? 'modal-xwide' : wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="muted small">{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, description, confirmText, expected, requireType, danger = true, busy, onCancel, onConfirm }: {
  title: string; description?: React.ReactNode; confirmText?: string; expected?: string;
  requireType?: boolean; danger?: boolean; busy?: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const [value, setValue] = useState('');
  const needType = requireType ?? Boolean(expected);
  const disabled = Boolean(busy) || (needType && value !== expected);
  return (
    <Modal title={title} onClose={onCancel} footer={
      <>
        <button className="btn" onClick={onCancel} disabled={busy}>取消</button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={disabled}>
          {busy ? '处理中…' : (confirmText || '确认删除')}
        </button>
      </>
    }>
      {description && <div className="notice-box">{description}</div>}
      {needType && (
        <Field label={<>请输入 <code>{expected}</code> 以确认</>}>
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={expected} />
        </Field>
      )}
    </Modal>
  );
}

export function Field({ label, hint, children, full }: { label?: React.ReactNode; hint?: string; children: React.ReactNode; full?: boolean }) {
  return (
    <label className={`field ${full ? 'field-full' : ''}`}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Badge({ children, tone }: { children: React.ReactNode; tone?: 'green' | 'red' | 'amber' | 'blue' | 'muted' | 'orange' }) {
  return <span className={`badge badge-${tone ?? 'muted'}`}>{children}</span>;
}

export function StatusBadge({ value }: { value: unknown }) {
  const s = value === undefined || value === null || value === '' ? '-' : String(value);
  return <Badge tone={statusTone(s)}>{s}</Badge>;
}

export function StateBox({ loading, error, empty, onRetry, emptyText = '暂无数据', children }: {
  loading?: boolean; error?: string | null; empty?: boolean; onRetry?: () => void; emptyText?: string; children?: React.ReactNode;
}) {
  if (loading) return <div className="state-box"><div className="spinner" />加载中…</div>;
  if (error) return (
    <div className="state-box state-error">
      <div><Icon name="alert" size={20} /> <strong>加载失败</strong><p>{error}</p></div>
      {onRetry && <button className="btn" onClick={onRetry}>重试</button>}
    </div>
  );
  if (empty) return <div className="state-box muted">{emptyText}</div>;
  return <>{children}</>;
}

export function JsonEditor({ value, onChange, rows = 12, label, formatLabel = '格式化 JSON' }: {
  value: string; onChange: (v: string) => void; rows?: number; label?: string; formatLabel?: string;
}) {
  const { toast } = useToast();
  const [invalid, setInvalid] = useState('');
  const format = () => {
    try {
      const parsed = JSON.parse(value || 'null');
      onChange(JSON.stringify(parsed, null, 2));
      setInvalid('');
      toast('JSON 已格式化');
    } catch (e) {
      setInvalid(errText(e));
    }
  };
  return (
    <div className="json-editor">
      {(label || formatLabel) && (
        <div className="row-between mb-8">
          <span className="field-label">{label || 'JSON 编辑器'}</span>
          <button type="button" className="btn btn-sm" onClick={format}>{formatLabel}</button>
        </div>
      )}
      <textarea className="code-area mono" rows={rows} value={value} onChange={(e) => { onChange(e.target.value); setInvalid(''); }} spellCheck={false} />
      {invalid && <div className="text-danger small mt-4">JSON 格式错误：{invalid}</div>}
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { toast } = useToast();
  return (
    <button className="btn btn-sm" onClick={() => copyText(text, () => toast('已复制到剪贴板'))}>
      <Icon name="copy" size={14} /> {label || '复制'}
    </button>
  );
}

export function SecretOnceModal({ title, secret, note, onClose }: { title: string; secret: string; note?: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>我已保存</button>}>
      <div className="banner-warn"><Icon name="alert" size={16} /> 此密钥仅显示一次，关闭后无法再次查看，请立即保存。</div>
      {note && <p className="muted small">{note}</p>}
      <div className="secret-box mono"><span>{secret}</span><CopyButton text={secret} /></div>
    </Modal>
  );
}
