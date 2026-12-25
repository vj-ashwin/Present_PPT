"use client";

import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useAdminSession } from "./use-admin-session";
import { useAuth } from "./use-auth";

const ITEM_CLASS =
  "flex min-h-11 w-full items-center px-4 text-left text-sm font-medium text-slate-700 hover:bg-slate-100";

/** Holds every header link on phones, where they do not fit side by side. */
export function MobileMenu() {
  const { user, loading, signOut } = useAuth();
  const admin = useAdminSession();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const links = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/projects", label: "Projects" },
    ...(admin ? [{ href: "/admin", label: "Admin" }] : []),
    ...(user ? [{ href: "/settings", label: "Settings" }] : []),
    ...(!user && !loading ? [{ href: "/signin", label: "Sign in" }] : []),
  ];
  const Icon = open ? X : Menu;

  return (
    <div ref={rootRef} className="sm:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-md text-slate-700 hover:bg-slate-100"
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </button>
      {open ? (
        <nav
          id={menuId}
          aria-label="Main"
          className="absolute inset-x-0 top-full border-b border-slate-200 bg-white py-1 shadow-sm"
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              className={ITEM_CLASS}
            >
              {link.label}
            </Link>
          ))}
          {user ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                void signOut();
              }}
              className={`${ITEM_CLASS} border-t border-slate-200`}
            >
              Sign out
            </button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
