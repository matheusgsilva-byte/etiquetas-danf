"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Boxes, ClipboardList, History, Layers, LayoutDashboard, LogOut, Menu, Moon, Settings, Sun, UserRound, X } from "lucide-react";
import { api } from "@/lib/client/api";
import { LogoMark } from "./logo";
import { cx, ToastProvider } from "./ui";

const NAV = [
  { href: "/dashboard", label: "Painel", icon: LayoutDashboard },
  { href: "/pedidos", label: "Pedidos UpSeller", icon: ClipboardList },
  { href: "/massa", label: "Impressão em massa", icon: Boxes },
  { href: "/unificar", label: "Unificador", icon: Layers },
  { href: "/historico", label: "Histórico", icon: History },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
  { href: "/conta", label: "Conta", icon: UserRound },
];

function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 text-white">
      <LogoMark className="size-8" />
      <span className="font-display text-[17px] font-semibold tracking-tight">LabelHub</span>
    </Link>
  );
}

function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("lh-theme", next);
    } catch {}
    setTheme(next);
  };
  return { theme, toggle };
}

export function AppShell({
  user,
  orgName,
  children,
}: {
  user: { name: string; email: string };
  orgName: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { theme, toggle } = useTheme();

  useEffect(() => setOpen(false), [pathname]);

  async function logout() {
    setLeaving(true);
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 px-3" aria-label="Menu principal">
      {NAV.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] transition-colors",
              active
                ? "bg-white/[0.07] font-medium text-white before:absolute before:inset-y-2 before:-left-3 before:w-1 before:rounded-r before:bg-[#38d0f2] before:shadow-[0_0_14px_#38d0f2]"
                : "text-white/65 hover:bg-white/[0.04] hover:text-white",
            )}
          >
            <Icon className={cx("size-[18px] shrink-0", active && "text-[#38d0f2]")} aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  const footer = (
    <div className="space-y-3 border-t border-white/10 px-5 py-4 text-sm">
      <button
        type="button"
        onClick={toggle}
        className="flex w-full items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-white/75 hover:text-white"
      >
        <span className="flex items-center gap-2">
          {theme === "dark" ? <Moon className="size-4" aria-hidden /> : <Sun className="size-4" aria-hidden />}
          Tema {theme === "dark" ? "escuro" : "claro"}
        </span>
        <span className="text-xs text-white/45">trocar</span>
      </button>
      <div>
        <p className="truncate font-medium text-white">{orgName}</p>
        <p className="truncate text-white/55">{user.name}</p>
      </div>
      <button
        type="button"
        onClick={logout}
        disabled={leaving}
        className="inline-flex items-center gap-2 text-white/65 hover:text-white"
      >
        <LogOut className="size-4" aria-hidden /> Sair
      </button>
    </div>
  );

  return (
    <ToastProvider>
      <div className="min-h-dvh lg:pl-64">
        {/* Barra lateral (desktop) */}
        <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-white/[0.06] bg-night lg:flex">
          <div className="px-6 py-6">
            <Brand />
          </div>
          {nav}
          {footer}
        </aside>

        {/* Barra superior (celular/tablet) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-white/[0.06] bg-night px-4 lg:hidden">
          <Brand />
          <button type="button" onClick={() => setOpen(true)} className="rounded p-2 text-white" aria-label="Abrir menu">
            <Menu className="size-5" />
          </button>
        </header>
        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button type="button" className="absolute inset-0 bg-night/60" aria-label="Fechar menu" onClick={() => setOpen(false)} />
            <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-night">
              <div className="flex items-center justify-between px-5 py-5">
                <Brand />
                <button type="button" onClick={() => setOpen(false)} className="rounded p-2 text-white" aria-label="Fechar menu">
                  <X className="size-5" />
                </button>
              </div>
              {nav}
              {footer}
            </aside>
          </div>
        )}

        <UpsellerExpiredBanner />
        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-10 lg:py-8">{children}</main>
      </div>
    </ToastProvider>
  );
}

/** Aviso no topo quando a conexão com a UpSeller expira (para ninguém descobrir só na hora de imprimir). */
function UpsellerExpiredBanner() {
  const [expired, setExpired] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    let stop = false;
    const check = () =>
      api<{ connected: boolean; expired: boolean }>("/api/org/upseller")
        .then((r) => !stop && setExpired(r.connected && r.expired))
        .catch(() => undefined);
    check();
    const t = setInterval(check, 3 * 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [pathname]);
  if (!expired || pathname.startsWith("/configuracoes")) return null;
  return (
    <div className="border-b border-danger/40 bg-danger/10 px-4 py-2.5 text-sm sm:px-6 lg:px-10">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="text-danger">A conexão com a UpSeller expirou.</strong>
        <span className="text-ink-soft">Os pedidos e a busca de etiquetas param até reconectar.</span>
        <Link href="/configuracoes" className="font-semibold text-action hover:underline">
          Reconectar UpSeller
        </Link>
      </div>
    </div>
  );
}
