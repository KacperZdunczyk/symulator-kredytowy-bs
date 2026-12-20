import { useEffect, useState } from "react";
import { api, type Row, type Run } from "./api";
type Settings = {
  calendar: string;
  area_mode: string;
  regions: string[];
  age_mode: string;
  max_age: number | string;
  limits_enabled: boolean;
  limit_pct: string;
  surplus_enabled: boolean;
  min_surplus: string;
};
function useRegions() {
  const [list, set] = useState<string[]>([]);
  const [error, fail] = useState("");
  useEffect(() => {
    api<string[]>("regions")
      .then((x) => set(x.sort((a, b) => a.localeCompare(b, "pl"))))
      .catch(() => fail("Nie można pobrać województw. Odśwież stronę."));
  }, []);
  return { list, error };
}
export function CooperativeClient({ row }: { row: Row }) {
  const { list, error } = useRegions();
  return (
    <fieldset className="offer-dates">
      <legend>Członkostwo i obszar działania</legend>
      <label className="tick">
        <input
          name="member"
          type="checkbox"
          value="true"
          defaultChecked={!!row.member}
        />
        Członek banku spółdzielczego
      </label>
      {error && <p role="alert">{error}</p>}
      <label>
        Województwo zamieszkania lub siedziby
        <select
          name="home_region"
          key={list.length}
          defaultValue={String(row.home_region ?? "")}
        >
          <option value="">Nie podano</option>
          {!list.length && row.home_region && (
            <option>{row.home_region}</option>
          )}
          {list.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
export function Policy({ run }: { run: Run }) {
  const [data, set] = useState<Settings>();
  const [stored, remember] = useState<Settings>();
  const [saved, notify] = useState(false);
  const { list, error } = useRegions();
  useEffect(() => {
    run(async () => {
      const settings = await api<Settings>("admin/settings");
      remember(settings);
      set(settings);
    });
  }, []);
  if (!data) return <p>Wczytywanie ustawień…</p>;
  const change = (x: Partial<Settings>) => {
    notify(false);
    set({ ...data, ...x });
  };
  const mode = (key: "area_mode" | "age_mode") => (
    <label>
      Tryb weryfikacji
      <select
        value={data[key]}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        <option value="OFF">Wyłączona</option>
        <option value="WARN">Ostrzeżenie dla doradcy</option>
        <option value="BLOCK">
          {key === "area_mode"
            ? "Blokada symulacji"
            : "Odmowa przy przekroczeniu"}
        </option>
      </select>
    </label>
  );
  const invalid = data.area_mode !== "OFF" && !data.regions.length;
  return (
    <form
      className="policy"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const updated = await api<Settings>("admin/settings", "PUT", {
            ...data,
            max_age: data.age_mode === "OFF" ? stored?.max_age : data.max_age,
            limit_pct: data.limits_enabled
              ? data.limit_pct.replace(",", ".")
              : stored?.limit_pct,
            min_surplus: data.surplus_enabled
              ? data.min_surplus.replace(",", ".")
              : stored?.min_surplus,
          });
          remember(updated);
          set(updated);
          notify(true);
        });
      }}
    >
      <section>
        <h2>Zasady naliczania odsetek</h2>
        <label>
          Kalendarz odsetkowy
          <select
            value={data.calendar}
            onChange={(e) => change({ calendar: e.target.value })}
          >
            {["ACT_365", "ACT_360", "30_360"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </section>
      <section>
        <h2>Ocena zdolności kredytowej</h2>
        <div className="rule">
          <div>
            <label className="tick">
              <input
                type="checkbox"
                checked={data.limits_enabled}
                onChange={(e) =>
                  change({
                    limits_enabled: e.target.checked,
                  })
                }
              />
              Limity kart kredytowych i debetów
            </label>
            Miesięczne obciążenie liczone od sumy przyznanych limitów.
          </div>
          {data.limits_enabled && (
            <label>
              Obciążenie (%)
              <input
                required
                inputMode="decimal"
                pattern="[0-9]+([.,][0-9]{1,6})?"
                value={data.limit_pct}
                onChange={(e) => change({ limit_pct: e.target.value })}
              />
            </label>
          )}
        </div>
        <div className="rule">
          <div>
            <label className="tick">
              <input
                type="checkbox"
                checked={data.surplus_enabled}
                onChange={(e) =>
                  change({
                    surplus_enabled: e.target.checked,
                  })
                }
              />
              Minimalna nadwyżka finansowa
            </label>
            Kwota, która musi pozostać po pokryciu kosztów, zobowiązań i nowej
            raty.
          </div>
          {data.surplus_enabled && (
            <label>
              Miesięcznie (zł)
              <input
                required
                inputMode="decimal"
                pattern="[0-9]+([.,][0-9]{1,2})?"
                value={data.min_surplus}
                onChange={(e) => change({ min_surplus: e.target.value })}
              />
            </label>
          )}
        </div>
        <h3>Wiek w dniu ostatniej raty</h3>
        <div className="fields">
          {mode("age_mode")}
          {data.age_mode !== "OFF" && (
            <label>
              Maksymalny wiek (lata)
              <input
                type="number"
                min="18"
                max="120"
                required
                value={data.max_age}
                onChange={(e) => change({ max_age: e.target.value })}
              />
            </label>
          )}
        </div>
        <p>
          Przekroczenie limitu następuje po dniu wskazanych urodzin. Weryfikacja
          dotyczy klientów z numerem PESEL.
        </p>
      </section>
      <section>
        <h2>Obszar działania banku</h2>
        {mode("area_mode")}
        {data.area_mode !== "OFF" && (
          <>
            <p>
              Sprawdzamy województwo zamieszkania klienta lub siedziby firmy.
              Brak danych podlega tej samej regule co lokalizacja poza obszarem
              banku.
            </p>
            {error && <p role="alert">{error}</p>}
            <strong>Obsługiwane województwa ({data.regions.length}/16)</strong>
            <div className="region-list">
              {list.map((x) => (
                <label className="tick" key={x}>
                  <input
                    type="checkbox"
                    checked={data.regions.includes(x)}
                    onChange={(e) =>
                      change({
                        regions: e.target.checked
                          ? [...data.regions, x]
                          : data.regions.filter((v) => v !== x),
                      })
                    }
                  />
                  {x}
                </label>
              ))}
            </div>
            {invalid && (
              <p role="alert">Wybierz co najmniej jedno województwo.</p>
            )}
          </>
        )}
      </section>
      <div className="bar">
        <button disabled={invalid}>Zapisz ustawienia</button>
        {saved && <strong role="status">Zapisano ustawienia</strong>}
      </div>
    </form>
  );
}
