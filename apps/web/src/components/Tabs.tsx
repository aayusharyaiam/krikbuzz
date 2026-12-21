import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem {
  id: string;
  label: string;
  icon?: ReactNode;
  badge?: string | number | null;
}

interface TabsProps {
  items: TabItem[];
  active: string;
  onChange: (id: string) => void;
  label: string;
  idPrefix: string;
}

/**
 * WAI-ARIA tabs with roving tabindex: Left/Right/Home/End move focus and
 * selection, the active tab is the only one in the Tab order.
 */
export function Tabs({ items, active, onChange, label, idPrefix }: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const listRef = useRef<HTMLDivElement | null>(null);

  // On narrow screens the tab strip scrolls horizontally. Keep the active tab
  // centred so it is never hidden off the edge after keyboard or tap changes.
  useEffect(() => {
    const list = listRef.current;
    const index = items.findIndex((item) => item.id === active);
    const button = index >= 0 ? refs.current[index] : null;
    if (!list || !button || list.scrollWidth <= list.clientWidth) return;
    const left = button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2;
    const reduce =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ left: Math.max(0, left), behavior: reduce ? "auto" : "smooth" });
  }, [active, items]);

  const focusAndSelect = (index: number) => {
    const wrapped = (index + items.length) % items.length;
    const item = items[wrapped];
    if (!item) return;
    onChange(item.id);
    refs.current[wrapped]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        focusAndSelect(index + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        focusAndSelect(index - 1);
        break;
      case "Home":
        event.preventDefault();
        focusAndSelect(0);
        break;
      case "End":
        event.preventDefault();
        focusAndSelect(items.length - 1);
        break;
      default:
        break;
    }
  };

  return (
    <div className="tabs" role="tablist" aria-label={label} ref={listRef}>
      {items.map((item, index) => {
        const selected = item.id === active;
        return (
          <button
            key={item.id}
            ref={(element) => {
              refs.current[index] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            className={`tab${selected ? " tab--active" : ""}`}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.icon ? (
              <span className="tab__icon" aria-hidden="true">
                {item.icon}
              </span>
            ) : null}
            <span>{item.label}</span>
            {item.badge !== null && item.badge !== undefined && item.badge !== 0 ? (
              <span className="tab__badge" aria-label={`${item.badge} new`}>
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
