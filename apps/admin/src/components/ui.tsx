import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/**
 * Which of two width utilities wins is decided by their order in the stylesheet, not by
 * the order they are written -- `w-full` is emitted after `w-auto`, so a caller asking for
 * `w-auto` got full width anyway. The default is dropped when the caller brings its own.
 */
const defaultWidth = (className: string | undefined) =>
  className && /(?:^|\s)w-/.test(className) ? '' : 'w-full';

// --- Button ---------------------------------------------------------------

type Variant = 'primary' | 'default' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg border-accent hover:bg-accent-hover',
  default: 'bg-surface text-ink border-line hover:bg-hover',
  ghost: 'bg-transparent text-muted border-transparent hover:bg-hover hover:text-ink',
  danger: 'bg-transparent text-danger border-line hover:bg-danger-soft',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', size = 'md', className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cx(
        'vk-press inline-flex items-center justify-center gap-1.5 rounded-[--radius-md] border font-medium',
        'disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-6 px-2 text-xs' : 'h-8 px-3 text-sm',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    />
  );
});

// --- Form fields ----------------------------------------------------------

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={cx(
          'h-8 rounded-[--radius-md] border border-line bg-surface px-2 text-sm text-ink',
          defaultWidth(className),
          'transition-colors placeholder:text-faint hover:border-line-strong disabled:opacity-50',
          className,
        )}
        {...rest}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...rest }, ref) {
    return (
      <select
        ref={ref}
        className={cx(
          'h-8 rounded-[--radius-md] border border-line bg-surface px-2 text-sm text-ink',
          defaultWidth(className),
          'transition-colors hover:border-line-strong',
          className,
        )}
        {...rest}
      />
    );
  },
);

export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string | undefined;
  htmlFor?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
  disabledReason,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  disabledReason?: string;
}) {
  return (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-2.5 py-1.5',
        disabled && 'cursor-not-allowed opacity-55',
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-3.5 shrink-0 accent-[--vk-accent]"
      />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm text-ink">{label}</span>
        {disabled && disabledReason ? (
          <span className="text-xs text-warning">{disabledReason}</span>
        ) : hint ? (
          <span className="text-xs text-muted">{hint}</span>
        ) : null}
      </span>
    </label>
  );
}

/** A short, editable list of short strings — email domains, and nothing longer. */
export function TagList({
  values,
  onChange,
  placeholder,
  addLabel,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  addLabel: string;
}) {
  const [draft, setDraft] = useState('');

  const add = () => {
    const value = draft.trim().toLowerCase();
    if (value && !values.includes(value)) onChange([...values, value]);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {values.map((value) => (
            <li key={value}>
              <span className="inline-flex h-6 items-center gap-1 rounded-[--radius-sm] border border-line bg-sunken pr-1 pl-2 text-xs">
                <code className="font-mono">{value}</code>
                <button
                  type="button"
                  aria-label={`remove ${value}`}
                  onClick={() => onChange(values.filter((v) => v !== value))}
                  className="vk-press rounded-[--radius-sm] px-1 text-faint hover:text-danger"
                >
                  ×
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-1.5">
        <Input
          value={draft}
          placeholder={placeholder ?? ''}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" size="md" onClick={add} disabled={draft.trim().length === 0}>
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

// --- Feedback -------------------------------------------------------------

type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const TONES: Record<Tone, string> = {
  neutral: 'bg-sunken text-muted border-line',
  accent: 'bg-accent-soft text-accent border-transparent',
  success: 'bg-success-soft text-success border-transparent',
  warning: 'bg-warning-soft text-warning border-transparent',
  danger: 'bg-danger-soft text-danger border-transparent',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex h-5 items-center rounded-[--radius-sm] border px-1.5 text-xs font-medium',
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Callout({ tone = 'danger', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div
      className={cx('vk-enter rounded-[--radius-md] border px-3 py-2 text-sm', TONES[tone])}
      role="alert"
    >
      {children}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="px-3 py-10 text-center text-sm text-faint">{children}</p>;
}

export function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-3.5 animate-spin rounded-full border-2 border-line border-t-accent"
    />
  );
}

/**
 * The rest of a row's actions. A row with four buttons could not shrink, so the table
 * grew a horizontal scrollbar and the rows stopped being one height; the common action
 * stays visible and the rare ones move in here.
 *
 * Native popover, so dismissing on an outside click or Escape costs nothing. Only the
 * placement needs code, since anchor positioning is not everywhere yet.
 */
export function MoreActions({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const place = () => {
    const from = trigger.current?.getBoundingClientRect();
    const to = panel.current;
    if (!from || !to) return;
    to.style.top = `${Math.round(from.bottom + 4)}px`;
    to.style.left = `${Math.round(Math.max(8, from.right - to.offsetWidth))}px`;
  };

  return (
    <>
      <Button
        ref={trigger}
        size="sm"
        aria-label={label}
        title={label}
        popoverTarget={id}
        onClick={() => requestAnimationFrame(place)}
      >
        &#8943;
      </Button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        onToggle={place}
        className="vk-card fixed m-0 w-max min-w-40 p-1"
      >
        <div className="flex flex-col items-stretch gap-1">{children}</div>
      </div>
    </>
  );
}

// --- Layout ---------------------------------------------------------------

export function Card({
  title,
  actions,
  children,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="vk-card overflow-hidden">
      {title || actions ? (
        <header className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
          <h2 className="text-sm font-medium text-ink">{title}</h2>
          {actions}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/**
 * `widths` declares the columns instead of letting the content discover them. Without it
 * a browser sizes each table from what happens to be in it, so two tables of the same
 * shape on one page line up only by luck -- and stop lining up when a row changes.
 * Give every entry a width; they are shares of the table, so they should total 100%.
 */
export function Table({
  head,
  widths,
  children,
}: {
  head: ReactNode[];
  widths?: string[];
  children: ReactNode;
}) {
  return (
    <div className="vk-scroll overflow-x-auto">
      <table className={cx('w-full border-collapse text-sm', widths && 'table-fixed')}>
        {widths ? (
          <colgroup>
            {widths.map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
        ) : null}
        <thead>
          <tr className="border-b border-line text-left">
            {head.map((cell, i) => (
              <th
                key={i}
                className="px-3 py-1.5 text-xs font-medium tracking-wide text-faint uppercase"
              >
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <tr className="border-b border-line last:border-0 hover:bg-hover">{children}</tr>;
}

export function Cell({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  /** What a truncated cell hides, so nothing is lost to the ellipsis. */
  title?: string | undefined;
}) {
  return (
    <td className={cx('px-3 py-1.5 align-middle', className)} title={title}>
      {children}
    </td>
  );
}

// --- Dialog ---------------------------------------------------------------

export function Dialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="vk-dialog m-auto w-[min(30rem,calc(100vw-2rem))] rounded-[--radius-lg] border border-line bg-surface p-0 text-ink"
    >
      <header className="border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-medium">{title}</h2>
      </header>
      <div className="p-4">{children}</div>
    </dialog>
  );
}
