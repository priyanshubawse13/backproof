import { useId } from 'react';
import { OPERANDS, OPS, info, problems, type Condition, type Operand, type OperandKind, type Rules } from '../lib/rules';

interface Props {
  rules: Rules;
  onChange: (r: Rules) => void;
}

const newCondition = (): Condition => ({ left: { kind: 'close' }, op: 'crosses_above', right: { kind: 'sma', len: 50 } });

export default function RuleBuilder({ rules, onChange }: Props) {
  const set = (patch: Partial<Rules>) => onChange({ ...rules, ...patch });
  const issues = problems(rules);
  const long = rules.direction === 'long';
  return (
    <div className="space-y-4 rounded border border-paper-line bg-paper-raised p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="rb-dir" className="text-ink-soft">This strategy will</label>
        <select id="rb-dir" className="field h-8 w-auto" value={rules.direction} onChange={(e) => set({ direction: e.target.value as Rules['direction'] })}>
          <option value="long">buy, then sell</option>
          <option value="short">sell short, then buy back</option>
        </select>
      </div>

      <ConditionList
        title={long ? 'Buy when all of these are true' : 'Sell short when all of these are true'}
        items={rules.entry}
        onChange={(entry) => set({ entry })}
        joiner="and"
      />
      <ConditionList
        title={long ? 'Sell when any of these happens' : 'Buy back when any of these happens'}
        items={rules.exit}
        onChange={(exit) => set({ exit })}
        joiner="or"
        emptyNote="Optional if you set a stop or target below."
      />

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Safety exits <span className="font-normal text-ink-mute">(checked on every bar)</span></legend>
        <div className="grid grid-cols-2 gap-2">
          <Risk label="Stop-loss" unit="%" hint="Sell if the trade loses this much" value={rules.stopLoss} dflt={8} onChange={(v) => set({ stopLoss: v })} />
          <Risk label="Profit target" unit="%" hint="Sell once the trade gains this much" value={rules.takeProfit} dflt={20} onChange={(v) => set({ takeProfit: v })} />
          <Risk label="Trailing stop" unit="%" hint="Sell after this fall from the trade's best price" value={rules.trailingStop} dflt={10} onChange={(v) => set({ trailingStop: v })} />
          <Risk label="Time limit" unit="bars" hint="Sell after this many candles" value={rules.maxBars} dflt={20} onChange={(v) => set({ maxBars: v })} integer />
        </div>
      </fieldset>

      {issues.length > 0 && (
        <ul className="space-y-1 rounded border border-caution/30 bg-caution-tint px-3 py-2 text-sm text-ink" aria-live="polite">
          {issues.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
    </div>
  );
}

function ConditionList({ title, items, onChange, joiner, emptyNote }: { title: string; items: Condition[]; onChange: (c: Condition[]) => void; joiner: string; emptyNote?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{title}</legend>
      <ol className="space-y-2">
        {items.map((c, i) => (
          <li key={i}>
            {i > 0 && <span className="mb-1 block text-xs font-medium uppercase text-ink-faint">{joiner}</span>}
            <ConditionRow
              value={c}
              onChange={(n) => onChange(items.map((x, j) => (j === i ? n : x)))}
              onRemove={() => onChange(items.filter((_, j) => j !== i))}
            />
          </li>
        ))}
      </ol>
      {!items.length && emptyNote && <p className="text-sm text-ink-mute">{emptyNote}</p>}
      {items.length < 5 && (
        <button type="button" className="mt-2 text-sm font-medium text-signal hover:underline" onClick={() => onChange([...items, newCondition()])}>
          + Add a condition
        </button>
      )}
    </fieldset>
  );
}

function ConditionRow({ value, onChange, onRemove }: { value: Condition; onChange: (c: Condition) => void; onRemove: () => void }) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded bg-paper px-2 py-2">
      <OperandPicker id={`${id}-l`} label="First value" value={value.left} onChange={(left) => onChange({ ...value, left })} />
      <select aria-label="Comparison" className="field h-8 w-auto" value={value.op} onChange={(e) => onChange({ ...value, op: e.target.value as Condition['op'] })}>
        {OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </select>
      <OperandPicker id={`${id}-r`} label="Second value" value={value.right} onChange={(right) => onChange({ ...value, right })} />
      <button type="button" className="ml-auto h-8 rounded px-2 text-sm text-ink-mute hover:bg-paper-sunk hover:text-loss" onClick={onRemove} aria-label="Remove this condition">Remove</button>
    </div>
  );
}

function OperandPicker({ id, label, value, onChange }: { id: string; label: string; value: Operand; onChange: (o: Operand) => void }) {
  const meta = info(value.kind);
  const pick = (kind: OperandKind) => {
    const m = info(kind);
    onChange(kind === 'number' ? { kind, value: value.kind === 'number' ? value.value : 50 } : m.hasLen ? { kind, len: value.len ?? m.defaultLen } : { kind });
  };
  return (
    <span className="inline-flex items-center gap-1">
      <select id={id} aria-label={label} className="field h-8 w-auto max-w-[190px]" value={value.kind} onChange={(e) => pick(e.target.value as OperandKind)}>
        {OPERANDS.map((o) => <option key={o.kind} value={o.kind}>{o.label}</option>)}
      </select>
      {meta.hasLen && (
        <input aria-label={`${label}: length in bars`} type="number" min={1} max={500} step={1} className="field num h-8 w-16"
          value={value.len ?? meta.defaultLen} onChange={(e) => onChange({ ...value, len: Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 1))) })} />
      )}
      {value.kind === 'number' && (
        <input aria-label={`${label}: number`} type="number" step="any" className="field num h-8 w-20"
          value={value.value ?? 0} onChange={(e) => onChange({ ...value, value: Number(e.target.value) || 0 })} />
      )}
    </span>
  );
}

function Risk({ label, unit, hint, value, dflt, onChange, integer }: { label: string; unit: string; hint: string; value: number | null; dflt: number; onChange: (v: number | null) => void; integer?: boolean }) {
  const id = useId();
  const on = value !== null;
  return (
    <div className={`rounded border px-2 py-1.5 ${on ? 'border-signal/40 bg-paper' : 'border-paper-line'}`}>
      <label className="flex items-center gap-2 text-sm" htmlFor={`${id}-on`}>
        <input id={`${id}-on`} type="checkbox" className="accent-signal" checked={on} onChange={(e) => onChange(e.target.checked ? dflt : null)} />
        {label}
      </label>
      {on ? (
        <span className="mt-1 flex items-center gap-1">
          <input aria-label={`${label} in ${unit}`} type="number" min={integer ? 1 : 0.1} max={integer ? 5000 : 99} step={integer ? 1 : 0.5} className="field num h-8 w-20"
            value={value ?? dflt} onChange={(e) => {
              const raw = Number(e.target.value);
              const v = integer ? Math.max(1, Math.min(5000, Math.round(raw || 1))) : Math.max(0.1, Math.min(99, raw || 0.1));
              onChange(v);
            }} />
          <span className="text-xs text-ink-mute">{unit}</span>
        </span>
      ) : (
        <p className="mt-0.5 text-xs text-ink-mute">{hint}</p>
      )}
    </div>
  );
}
