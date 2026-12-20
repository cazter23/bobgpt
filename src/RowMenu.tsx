// The ⋯ button on a sidebar row (a chat or a folder), and the small menu it opens.
//
// The menu is drawn in <body>, positioned next to the button, because the sidebar's list scrolls and would
// otherwise cut it off. It closes on a choice, Escape, a click elsewhere, scrolling or resizing the window.
// Keys: the arrow keys (and Home/End) move between items, Enter or Space chooses, Escape or Tab closes.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronIcon, DotsIcon } from './icons';

export type MenuItem = {
  id?: string; // optional unique key when two items could share a label (e.g. duplicate folder names)
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  children?: MenuItem[]; // opens a submenu to the side
  disabled?: boolean;
  dividerBefore?: boolean;
  danger?: boolean; // drawn in red, after a dividing line
  returnFocus?: boolean; // after choosing it, the focus goes back to ⋯ (otherwise what the choice opens takes it)
};

type SubState = { id: string; label: string; items: MenuItem[]; anchor: HTMLElement; pos: { top: number; left: number }; focusFirst: boolean };

/**
 * `label` names the row for screen readers, e.g. 'Options for "Trip to Lisbon"'. `keepShown` keeps ⋯ visible
 * even when the row isn't hovered, e.g. while a panel it opened is up, so the focus can come back to it.
 */
export default function RowMenu({ items, label, keepShown }: { items: MenuItem[]; label: string; keepShown?: boolean }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null); // null = closed
  const [sub, setSub] = useState<SubState | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  function openMenu() {
    const r = buttonRef.current!.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left });
  }

  function close(returnFocus: boolean) {
    setSub(null);
    setPos(null);
    if (returnFocus) buttonRef.current?.focus();
  }

  function openSub(item: MenuItem, anchor: HTMLElement, focusFirst: boolean) {
    if (!item.children?.length || item.disabled) return;
    const r = anchor.getBoundingClientRect();
    setSub({ id: item.id ?? item.label, label: item.label, items: item.children, anchor, pos: { top: r.top - 4, left: r.right + 4 }, focusFirst });
  }

  // Once the menu's size is known: open it upwards if there's no room below, and keep it inside the window.
  useLayoutEffect(() => {
    if (!pos || !menuRef.current || !buttonRef.current) return;
    const b = buttonRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    let top = b.bottom + 4;
    if (top + m.height > window.innerHeight - 8) top = Math.max(8, b.top - m.height - 4);
    const left = Math.max(8, Math.min(b.left, window.innerWidth - m.width - 8));
    if (top !== pos.top || left !== pos.left) setPos({ top, left });
  }, [pos]);

  // Keep the submenu inside the window (flipping to the left side if there's no room on the right).
  useLayoutEffect(() => {
    if (!sub || !subMenuRef.current) return;
    const a = sub.anchor.getBoundingClientRect();
    const m = subMenuRef.current.getBoundingClientRect();
    let left = a.right + 4;
    if (left + m.width > window.innerWidth - 8) left = Math.max(8, a.left - m.width - 4);
    const top = Math.max(8, Math.min(a.top - 4, window.innerHeight - m.height - 8));
    if (top !== sub.pos.top || left !== sub.pos.left) setSub((cur) => (cur ? { ...cur, pos: { top, left } } : null));
  }, [sub]);

  // On opening, the first item gets the focus, so the menu can be used from the keyboard straight away.
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open]);

  useEffect(() => {
    if (sub?.focusFirst) subMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [sub?.id, sub?.focusFirst]);

  useEffect(() => {
    if (!open) return;
    const inside = (target: EventTarget | null) =>
      menuRef.current?.contains(target as Node) || subMenuRef.current?.contains(target as Node) || buttonRef.current?.contains(target as Node);
    const onDown = (e: MouseEvent) => !inside(e.target) && close(false);
    const onScroll = (e: Event) => !menuRef.current?.contains(e.target as Node) && !subMenuRef.current?.contains(e.target as Node) && close(false);
    const onResize = () => close(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true); // true: also scrolling inside the sidebar's list
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const enabled = [...menuRef.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => enabled[(i + enabled.length) % enabled.length]?.focus();
    if (e.key === 'ArrowDown') focus(at + 1);
    else if (e.key === 'ArrowUp') focus(at - 1);
    else if (e.key === 'Home') focus(0);
    else if (e.key === 'End') focus(enabled.length - 1);
    else if (e.key === 'ArrowRight' && document.activeElement instanceof HTMLButtonElement) {
      const id = document.activeElement.dataset.itemId;
      const item = items.find((it) => (it.id ?? it.label) === id);
      if (item?.children?.length) openSub(item, document.activeElement, true);
      else return;
    } else if (e.key === 'Escape' || e.key === 'Tab') close(true);
    else return;
    e.preventDefault();
    e.stopPropagation(); // so Escape doesn't also close a panel or clear the search
  }

  function onSubKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const enabled = [...subMenuRef.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')];
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => enabled[(i + enabled.length) % enabled.length]?.focus();
    if (e.key === 'ArrowDown') focus(at + 1);
    else if (e.key === 'ArrowUp') focus(at - 1);
    else if (e.key === 'Home') focus(0);
    else if (e.key === 'End') focus(enabled.length - 1);
    else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      const anchor = sub?.anchor;
      setSub(null);
      anchor?.focus();
    } else if (e.key === 'Tab') close(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <>
      <button
        ref={buttonRef}
        className={`row-more${keepShown ? ' shown' : ''}`}
        aria-label={label}
        title="Options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close(false) : openMenu())}
      >
        <DotsIcon />
      </button>
      {pos &&
        createPortal(
          <>
            <div ref={menuRef} className="row-menu" role="menu" aria-label={label} style={pos} onKeyDown={onKeyDown}>
              {items.map((item) => {
                const key = item.id ?? item.label;
                const hasSub = !!item.children?.length;
                return (
                  <Fragment key={key}>
                    {(item.danger || item.dividerBefore) && <div className="row-menu-sep" role="separator" />}
                    <button
                      role="menuitem"
                      data-item-id={key}
                      className={`row-menu-item${item.danger ? ' danger' : ''}${sub?.id === key ? ' sub-open' : ''}`}
                      aria-haspopup={hasSub ? 'menu' : undefined}
                      aria-expanded={hasSub ? sub?.id === key : undefined}
                      disabled={item.disabled}
                      onMouseEnter={(e) => (hasSub ? openSub(item, e.currentTarget, false) : setSub(null))}
                      onClick={(e) => {
                        if (hasSub) {
                          openSub(item, e.currentTarget, true);
                          return;
                        }
                        close(!!item.returnFocus); // Rename's text box takes the focus itself
                        item.onSelect?.();
                      }}
                    >
                      {item.icon}
                      <span className="row-menu-label">{item.label}</span>
                      {hasSub && (
                        <span className="row-menu-chevron" aria-hidden="true">
                          <ChevronIcon />
                        </span>
                      )}
                    </button>
                  </Fragment>
                );
              })}
            </div>
            {sub && (
              <div ref={subMenuRef} className="row-menu row-submenu" role="menu" aria-label={sub.label} style={sub.pos} onKeyDown={onSubKeyDown}>
                {sub.items.map((child) => {
                  const key = child.id ?? child.label;
                  return (
                    <Fragment key={key}>
                      {(child.danger || child.dividerBefore) && <div className="row-menu-sep" role="separator" />}
                      <button
                        role="menuitem"
                        className={`row-menu-item${child.danger ? ' danger' : ''}`}
                        disabled={child.disabled}
                        onClick={() => {
                          close(!!child.returnFocus);
                          child.onSelect?.();
                        }}
                      >
                        {child.icon}
                        <span className="row-menu-label">{child.label}</span>
                      </button>
                    </Fragment>
                  );
                })}
              </div>
            )}
          </>,
          document.body,
        )}
    </>
  );
}
