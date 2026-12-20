import { Policy } from "./Cooperative";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Landmark,
  ShieldCheck,
  LogOut,
  Moon,
  Sun,
  Users,
  Calculator,
  Layers,
  Settings,
  History as Clock,
} from "lucide-react";
import { api, type Run } from "./api";
import { Catalog } from "./Catalog";
import { Simulation, History } from "./Simulation";
import "./style.css";
const tabs = [
  "Symulacja",
  "Klienci",
  "Produkty",
  "Polityka kredytowa",
  "Historia",
];
const icons = [Calculator, Users, Layers, Settings, Clock];
type Access = { configured: boolean; authenticated: boolean };
function Administration({ run }: { run: Run }) {
  const [access, set] = useState<Access>();
  const [section, change] = useState(1);
  useEffect(() => {
    let active = true;
    const check = () =>
      api<Access>("admin/session").then((x) => {
        if (active) set(x);
      });
    const expired = () => set({ configured: true, authenticated: false });
    run(check);
    window.addEventListener("admin-expired", expired);
    const timer = setInterval(() => check().catch(expired), 30000);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("admin-expired", expired);
    };
  }, []);
  if (!access) return <p>Sprawdzanie dostępu…</p>;
  if (!access.authenticated)
    return (
      <section className="login">
        <ShieldCheck size={30} />
        <h2>
          {access.configured
            ? "Logowanie administratora"
            : "Pierwsza konfiguracja konta"}
        </h2>
        {!access.configured && (
          <p>Ustaw własne hasło konta admin. Użyj co najmniej 12 znaków.</p>
        )}
        <form
          key={String(access.configured)}
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const username = String(form.get("username")),
              password = String(form.get("password"));
            run(async () => {
              if (!access.configured) {
                if (password !== form.get("repeat"))
                  throw Error("Podane hasła nie są identyczne.");
                await api("admin/setup", "POST", { username, password });
                set({ configured: true, authenticated: false });
              }
              await api("admin/login", "POST", { username, password });
              set({ configured: true, authenticated: true });
              change(1);
            });
          }}
        >
          <label>
            Login
            <input
              name="username"
              autoComplete="username"
              required
              defaultValue="admin"
              readOnly={!access.configured}
            />
          </label>
          <label>
            Hasło
            <input
              name="password"
              type="password"
              autoComplete={
                access.configured ? "current-password" : "new-password"
              }
              required
              minLength={access.configured ? 1 : 12}
              maxLength={256}
            />
          </label>
          {!access.configured && (
            <label>
              Powtórz hasło
              <input
                name="repeat"
                type="password"
                autoComplete="new-password"
                required
              />
            </label>
          )}
          <button className="full">
            {access.configured ? "Zaloguj się" : "Ustaw hasło i zaloguj się"}
          </button>
        </form>
        <details>
          <summary>Nie pamiętasz hasła?</summary>
          <p>
            Właściciel usługi może zmienić hasło administratora w ustawieniach Render (ADMIN_PASSWORD) i ponownie wdrożyć aplikację.
          </p>
        </details>
      </section>
    );
  return (
    <>
      <header className="admin-tabs">
        <div className="bar">
          {[1, 2, 3].map((i) => {
            const Icon = icons[i];
            return (
              <button
                key={i}
                className={section === i ? "" : "light"}
                onClick={() => change(i)}
              >
                <Icon />
                {tabs[i]}
              </button>
            );
          })}
        </div>
        <button
          className="light"
          onClick={() =>
            run(async () => {
              await api("admin/logout", "POST");
              set({ configured: true, authenticated: false });
            })
          }
        >
          <LogOut />
          Wyloguj administratora
        </button>
      </header>
      {section === 3 ? (
        <Policy run={run} />
      ) : (
        <Catalog key={section} client={section === 1} run={run} />
      )}
    </>
  );
}
function App() {
  const [dark, setDark] = useState(
    () => localStorage.getItem("appearance") === "dark",
  );
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("appearance", dark ? "dark" : "light");
  }, [dark]);
  const [tab, go] = useState(0),
    [message, notify] = useState(""),
    [busy, lock] = useState(false);
  const run: Run = async (job) => {
    lock(true);
    notify("");
    try {
      await job();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
      window.scrollTo(0, 0);
    } finally {
      lock(false);
    }
  };
  function navigate(i: number) {
    notify("");
    go(i);
  }
  return (
    <>
      <nav>
        <button className="brand" onClick={() => navigate(0)}>
          <Landmark />
          Symulator kredytowy
        </button>
        {[0, 4].map((i) => {
          const name = tabs[i];
          const Icon = icons[i];
          return (
            <button
              key={i}
              className={tab === i ? "active" : ""}
              onClick={() => navigate(i)}
            >
              <Icon />
              {name}
            </button>
          );
        })}
        <button
          className={tab === 5 ? "active" : ""}
          onClick={() => navigate(5)}
        >
          <ShieldCheck />
          Administracja
        </button>
        <button className="theme" onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
          {dark ? "Tryb jasny" : "Tryb ciemny"}
        </button>
      <form method="post" action="/logout"><button type="submit"><LogOut/>Zakończ sesję</button></form></nav>
      <main>
        <h1>
          {tab === 5
            ? "Panel administratora"
            : tab === 0
              ? "Symulacja kredytu"
              : "Historia"}
        </h1>
        {message && (
          <p role="alert" className="warn">
            {message}
          </p>
        )}
        <fieldset disabled={busy}>
          {tab === 0 ? (
            <Simulation run={run} />
          ) : tab === 4 ? (
            <History />
          ) : (
            <Administration run={run} />
          )}
        </fieldset>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
