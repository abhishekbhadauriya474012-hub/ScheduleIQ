export function SectionTabs<T extends string>({ value, onChange, items, label }: {
  value: T;
  onChange: (value: T) => void;
  items: { value: T; label: string; count?: number }[];
  label: string;
}) {
  return <div className="section-tabs" role="group" aria-label={label}>
    {items.map((item) => <button key={item.value} type="button" aria-pressed={value === item.value}
      className={value === item.value ? "is-active" : ""} onClick={() => onChange(item.value)}>
      {item.label}{item.count !== undefined && <span className="count-badge">{item.count.toLocaleString()}</span>}
    </button>)}
  </div>;
}
